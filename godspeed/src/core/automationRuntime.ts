/** Runs Automation Engine rules against live data. Subscribes to the domain event bus. */
import { db } from '@/db/db';
import type { AutomationAction, AutomationExecution, AutomationRule, Task, TriggerType } from '@/db/types';
import { uid } from '@/lib/id';
import { DAY, HOUR } from '@/lib/time';
import { subscribe, type DomainEvent } from './events';
import { evaluateCondition, fillTemplate, gate, lastReviewSlot, needsApproval, type Facts, type Subject } from './engines/automation';
import { createTask } from '@/db/repo/tasks';
import { setMilestoneMetric } from '@/db/repo/objectives';
import { logActivity, requireText, stamp, ValidationError } from '@/db/repo/base';
import { generatePlan, generateWeeklyReview, notify, recalculatePriorities, recommendStudySession, saveRecommendation } from './service';

/* ------------------------------ Rules CRUD ----------------------------- */

export async function saveRule(input: Partial<AutomationRule> & { name: string; trigger: AutomationRule['trigger']; actions: AutomationAction[] }): Promise<AutomationRule> {
  requireText(input.name, 'Rule name');
  if (!input.actions.length) throw new ValidationError('Add at least one action.');
  const existing = input.id ? await db.automationRules.get(input.id) : undefined;
  const base = existing ?? (stamp({}) as AutomationRule);
  const rule: AutomationRule = {
    ...base,
    name: input.name.trim(),
    description: input.description ?? existing?.description ?? '',
    enabled: input.enabled ?? existing?.enabled ?? true,
    trigger: input.trigger,
    condition: input.condition ?? null,
    actions: input.actions,
    cooldownMinutes: Math.max(0, input.cooldownMinutes ?? existing?.cooldownMinutes ?? 0),
    lastRunAt: existing?.lastRunAt ?? null,
    lastCheckedAt: existing?.lastCheckedAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await db.automationRules.put(rule);
  await logActivity('automation', existing ? 'rule.updated' : 'rule.created', `${existing ? 'Updated' : 'Created'} automation “${rule.name}”`, { type: 'automationRule', id: rule.id });
  return rule;
}

export async function deleteRule(id: string): Promise<void> {
  await db.automationRules.delete(id);
}

/* ------------------------------- Subjects ------------------------------ */

async function taskFacts(t: Task): Promise<Facts> {
  return {
    title: t.title,
    category: t.category,
    kind: t.kind,
    importance: t.importance,
    status: t.status,
    hasDeadline: !!t.deadline,
    linkedToGoal: !!(t.links.goalId || t.links.objectiveId || t.links.milestoneId),
    linkedToProject: !!t.links.projectId,
    actualMinutes: t.actualMinutes ?? null,
  };
}

async function subjectsForEvent(rule: AutomationRule, e: DomainEvent): Promise<Subject[]> {
  const ref = e.ref;
  switch (rule.trigger.type) {
    case 'task.created':
    case 'task.completed': {
      if (!ref) return [];
      const t = await db.tasks.get(ref.id);
      if (!t) return [];
      return [{ ref, facts: await taskFacts(t), dedupeKey: `${rule.id}:${e.type}:${t.id}`, label: t.title }];
    }
    case 'calendar.updated':
      return [{ ref, facts: { change: String(e.payload.change ?? ''), kind: String(e.payload.kind ?? '') }, dedupeKey: `${rule.id}:calendar:${ref?.id ?? 'x'}:${e.at.slice(0, 16)}`, label: 'Calendar change' }];
    case 'milestone.completed': {
      if (!ref) return [];
      const m = await db.milestones.get(ref.id);
      const o = m && (await db.objectives.get(m.objectiveId));
      const g = o && (await db.goals.get(o.goalId));
      return [{ ref, facts: { title: m?.title ?? '', goal: g?.title ?? '' }, dedupeKey: `${rule.id}:milestone:${ref.id}:${m?.completedAt}`, label: m?.title ?? 'Milestone' }];
    }
    case 'skill.unlocked': {
      if (!ref) return [];
      const n = await db.skillNodes.get(ref.id);
      const t = n && (await db.skillTrees.get(n.treeId));
      return [{ ref, facts: { title: n?.title ?? '', tree: t?.title ?? '' }, dedupeKey: `${rule.id}:skill:${ref.id}:${e.at.slice(0, 16)}`, label: n?.title ?? 'Skill' }];
    }
    default:
      return [];
  }
}

const EVENT_TO_TRIGGER: Partial<Record<DomainEvent['type'], TriggerType>> = {
  'task.created': 'task.created',
  'task.completed': 'task.completed',
  'calendar.updated': 'calendar.updated',
  'milestone.completed': 'milestone.completed',
  'skill.unlocked': 'skill.unlocked',
};

/** Time-based subjects. `lastChecked` lets us flag catch-up runs for triggers missed while closed. */
async function subjectsForTime(rule: AutomationRule, now: Date): Promise<Subject[]> {
  const lastChecked = rule.lastCheckedAt ? new Date(rule.lastCheckedAt) : null;
  const closedGap = lastChecked ? now.getTime() - lastChecked.getTime() > 5 * 60000 : false;
  const p = rule.trigger.params;
  switch (rule.trigger.type) {
    case 'deadline.approaching': {
      const within = Number(p.withinHours ?? 48);
      const scope = String(p.scope ?? 'any');
      const out: Subject[] = [];
      const horizon = now.getTime() + within * HOUR;
      if (scope !== 'academic') {
        const tasks = await db.tasks.where('deadline').between(now.toISOString(), new Date(horizon).toISOString(), true, true).toArray();
        for (const t of tasks) {
          if (t.status === 'cancelled') continue;
          const entered = new Date(t.deadline!).getTime() - within * HOUR;
          out.push({
            ref: { type: 'task', id: t.id },
            facts: { ...(await taskFacts(t)), subjectType: 'task', hoursLeft: Math.round((new Date(t.deadline!).getTime() - now.getTime()) / HOUR), isComplete: t.status === 'done' },
            dedupeKey: `${rule.id}:deadline:${t.id}:${t.deadline}`,
            label: t.title,
            catchUp: closedGap && !!lastChecked && entered > lastChecked.getTime() && entered < now.getTime() - 5 * 60000,
          });
        }
      }
      if (scope !== 'task') {
        const recs = await db.academicRecords.where('dueAt').between(now.toISOString(), new Date(horizon).toISOString(), true, true).toArray();
        for (const r of recs) {
          const subj = await db.subjects.get(r.subjectId);
          const linked = await db.tasks.where('links.academicRecordId').equals(r.id).toArray();
          const studyMinutes = linked.reduce((a, t) => a + (t.status === 'done' ? t.actualMinutes ?? 0 : t.status !== 'cancelled' ? t.estimateMinutes ?? 0 : 0), 0);
          const entered = new Date(r.dueAt!).getTime() - within * HOUR;
          out.push({
            ref: { type: 'academicRecord', id: r.id },
            facts: { subjectType: r.type, title: r.title, category: subj?.name ?? '', hoursLeft: Math.round((new Date(r.dueAt!).getTime() - now.getTime()) / HOUR), isComplete: r.status === 'submitted' || r.status === 'graded', plannedStudyMinutes: studyMinutes },
            dedupeKey: `${rule.id}:deadline:${r.id}:${r.dueAt}`,
            label: r.title,
            catchUp: closedGap && !!lastChecked && entered > lastChecked.getTime() && entered < now.getTime() - 5 * 60000,
          });
        }
      }
      return out;
    }
    case 'project.inactive': {
      const days = Number(p.days ?? 14);
      const out: Subject[] = [];
      for (const pr of await db.projects.where('status').equals('active').toArray()) {
        const idle = (now.getTime() - new Date(pr.lastActivityAt).getTime()) / DAY;
        if (idle < days) continue;
        const openTasks = await db.tasks.where('links.projectId').equals(pr.id).filter((t) => t.status !== 'done' && t.status !== 'cancelled').count();
        out.push({ ref: { type: 'project', id: pr.id }, facts: { title: pr.title, daysInactive: Math.floor(idle), openTasks }, dedupeKey: `${rule.id}:inactive:${pr.id}:${pr.lastActivityAt}`, label: pr.title, catchUp: closedGap });
      }
      return out;
    }
    case 'review.scheduled': {
      const weekday = Number(p.weekday ?? 0);
      const time = String(p.time ?? '18:00');
      const slot = lastReviewSlot(now, weekday, time);
      // Only the most recent missed slot runs (no pile-up of missed weeks); only within 6 days.
      if (now.getTime() - slot.getTime() > 6 * DAY) return [];
      // A slot that passed before the rule last checked (or before it existed) is not owed.
      if (lastChecked && slot <= lastChecked) return [];
      return [{ ref: null, facts: { weekday }, dedupeKey: `${rule.id}:review:${slot.toISOString()}`, label: `Review ${slot.toLocaleDateString()}`, catchUp: now.getTime() - slot.getTime() > 10 * 60000 }];
    }
    default:
      return [];
  }
}

/* ------------------------------- Execution ----------------------------- */

async function runAction(a: AutomationAction, s: Subject, depth: number): Promise<string> {
  const f = s.facts;
  const p = a.params;
  switch (a.type) {
    case 'task.create': {
      const links: Task['links'] = {};
      if (s.ref?.type === 'academicRecord') {
        const r = await db.academicRecords.get(s.ref.id);
        if (r) Object.assign(links, { academicRecordId: r.id, subjectId: r.subjectId });
      } else if (s.ref?.type === 'project') links.projectId = s.ref.id;
      else if (s.ref?.type === 'milestone') links.milestoneId = s.ref.id;
      else if (s.ref?.type === 'skillNode') links.skillNodeId = s.ref.id;
      else if (s.ref?.type === 'task') {
        const t = await db.tasks.get(s.ref.id);
        if (t) Object.assign(links, t.links);
      }
      const title = fillTemplate(String(p.title || 'Follow up: {{title}}'), f);
      const offset = Number(p.deadlineOffsetHours ?? 0);
      const t = await createTask(
        {
          title,
          kind: (p.kind as Task['kind']) ?? 'task',
          category: String(p.category || f.category || 'Personal'),
          importance: (Number(p.importance) || 3) as Task['importance'],
          estimateMinutes: Number(p.estimateMinutes) || null,
          deadline: offset ? new Date(Date.now() + offset * HOUR).toISOString() : null,
          links,
          status: 'todo',
        },
        { depth: depth + 1 },
      );
      return `Created task “${t.title}”.`;
    }
    case 'notify': {
      const title = fillTemplate(String(p.title || 'Automation'), f);
      const body = fillTemplate(String(p.body || s.label), f);
      await notify(title, body, 'automation', s.ref);
      return `Notification: ${title}.`;
    }
    case 'report.generate': {
      const r = await generateWeeklyReview(new Date(), { previousWeek: Boolean(p.previousWeek) });
      await notify('Weekly report ready', `Week of ${r.weekStart}: ${r.stats.tasksCompleted} tasks completed.`, 'automation');
      return `Generated weekly report (${r.weekStart}).`;
    }
    case 'priority.recalculate': {
      const log = await recalculatePriorities('Automation: recalculate priorities');
      return log.summary;
    }
    case 'task.boostUrgency': {
      const amount = Math.max(0, Math.min(30, Number(p.amount ?? 15)));
      let ids: string[] = [];
      if (s.ref?.type === 'task') ids = [s.ref.id];
      else if (s.ref?.type === 'academicRecord') ids = (await db.tasks.where('links.academicRecordId').equals(s.ref.id).toArray()).filter((t) => t.status !== 'done' && t.status !== 'cancelled').map((t) => t.id);
      for (const id of ids) {
        const t = await db.tasks.get(id);
        if (t) await db.tasks.update(id, { urgencyBoost: Math.max(t.urgencyBoost, amount), updatedAt: new Date().toISOString() });
      }
      return ids.length ? `Raised urgency by ${amount} on ${ids.length} task(s).` : 'No open linked tasks to raise urgency on.';
    }
    case 'schedule.suggest': {
      const { proposal } = await generatePlan(Number(p.days ?? 1), { label: 'Suggested re-plan (automation)', depth });
      await notify('New schedule suggestion', `${proposal.blocks.length} blocks proposed. Review it in GODSPEED Core before anything changes.`, 'automation');
      return `Suggested a schedule (${proposal.blocks.length} blocks); waiting for your approval.`;
    }
    case 'review.recommend': {
      const title = fillTemplate(String(p.title || 'Review {{title}}'), f);
      await saveRecommendation({ type: 'review', title, source: 'automation', subject: s.ref, reasoning: [`Triggered by automation for ${s.label}.`], data: { links: s.ref?.type === 'project' ? { projectId: s.ref.id } : {} } });
      return `Recommended: ${title}.`;
    }
    case 'study.recommend': {
      if (s.ref?.type !== 'academicRecord') return 'Skipped: study sessions need an assignment or exam.';
      const r = await recommendStudySession(s.ref.id, depth + 1);
      return r ? `Recommended a ${r.estimatedMinutes}-min study session.` : 'Enough study time is already done or planned.';
    }
    case 'milestone.updateMetric': {
      const id = String(p.milestoneId ?? '');
      const m = await db.milestones.get(id);
      if (!m || m.criteria.type !== 'metric') return 'Skipped: milestone not found or not metric-based.';
      const amount = Number(p.amount ?? 1);
      await setMilestoneMetric(id, m.criteria.currentValue + amount, { depth: depth + 1 });
      return `Increased “${m.title}” by ${amount}.`;
    }
  }
}

let queue: Promise<void> = Promise.resolve();
/** Serialises automation work so concurrent events can't race the de-duplication checks. */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function executeRule(rule: AutomationRule, s: Subject, depth: number, trigger: TriggerType): Promise<AutomationExecution | null> {
  const now = new Date();
  const existingKeys = new Set((await db.automationExecutions.where('dedupeKey').equals(s.dedupeKey).toArray()).filter((x) => x.status !== 'failed' && x.status !== 'skipped').map((x) => x.dedupeKey));
  const recentExecutionCount = await db.automationExecutions.where('at').above(new Date(now.getTime() - 60000).toISOString()).filter((x) => x.status === 'success' || x.status === 'pending_approval').count();
  const g = gate({ rule, dedupeKey: s.dedupeKey, depth, now, existingKeys, recentExecutionCount });
  const base: Omit<AutomationExecution, 'status' | 'details' | 'pendingActions'> = { id: uid(), ruleId: rule.id, ruleName: rule.name, trigger, at: now.toISOString(), dedupeKey: s.dedupeKey, depth, subject: s.ref, catchUp: !!s.catchUp };
  if (!g.ok) {
    if (!g.log) return null;
    const ex: AutomationExecution = { ...base, status: 'skipped', details: [g.reason], pendingActions: [] };
    await db.automationExecutions.add(ex);
    return ex;
  }
  if (!evaluateCondition(rule.condition, s.facts)) return null; // condition false: nothing to do, nothing logged
  const auto = rule.actions.filter((a) => !needsApproval(a));
  const pending = rule.actions.filter(needsApproval);
  const details: string[] = [];
  if (s.catchUp) details.push('Caught up after the app was reopened.');
  let failed = false;
  for (const a of auto) {
    try {
      details.push(await runAction(a, s, depth));
    } catch (err) {
      failed = true;
      details.push(`Failed: ${(err as Error).message}`);
    }
  }
  if (pending.length) details.push(`${pending.length} action(s) waiting for your approval.`);
  const ex: AutomationExecution = { ...base, status: failed ? 'failed' : pending.length ? 'pending_approval' : 'success', details, pendingActions: pending };
  await db.automationExecutions.add(ex);
  await db.automationRules.update(rule.id, { lastRunAt: now.toISOString() });
  if (pending.length) await notify('Automation needs approval', `“${rule.name}” wants to: ${pending.map((p) => p.type).join(', ')}.`, 'automation');
  return ex;
}

/**
 * Queues rule evaluation for an event without blocking the write that emitted it
 * (automation-created records emit their own events, which join the same queue).
 */
export function handleEvent(e: DomainEvent): Promise<void> {
  const trigger = EVENT_TO_TRIGGER[e.type];
  if (!trigger) return Promise.resolve();
  void enqueue(async () => {
    const rules = (await db.automationRules.toArray()).filter((r) => r.enabled && r.trigger.type === trigger);
    for (const rule of rules) for (const s of await subjectsForEvent(rule, e)) await executeRule(rule, s, e.depth, trigger);
  });
  return Promise.resolve();
}

/** Resolves when all queued automation work has finished (used by tests and the UI). */
export async function automationIdle(): Promise<void> {
  let last: Promise<void> | null = null;
  while (last !== queue) {
    last = queue;
    await queue;
  }
}

/** Evaluates time-based triggers. Called on start-up (catch-up) and every minute while open. */
export async function runTimeTriggers(now = new Date()): Promise<number> {
  return enqueue(async () => {
    let ran = 0;
    const rules = (await db.automationRules.toArray()).filter((r) => r.enabled && ['deadline.approaching', 'project.inactive', 'review.scheduled'].includes(r.trigger.type));
    for (const rule of rules) {
      for (const s of await subjectsForTime(rule, now)) {
        const ex = await executeRule(rule, s, 0, rule.trigger.type);
        if (ex && ex.status !== 'skipped') ran++;
      }
      await db.automationRules.update(rule.id, { lastCheckedAt: now.toISOString() });
    }
    return ran;
  });
}

/** Approves or declines actions held for approval. */
export async function resolvePending(executionId: string, approve: boolean): Promise<void> {
  const ex = await db.automationExecutions.get(executionId);
  if (!ex || ex.status !== 'pending_approval') return;
  const details = [...ex.details];
  if (approve) {
    const facts: Facts = {};
    for (const a of ex.pendingActions) {
      try {
        details.push(`Approved: ${await runAction(a, { ref: ex.subject, facts, dedupeKey: ex.dedupeKey, label: ex.ruleName }, ex.depth)}`);
      } catch (err) {
        details.push(`Failed: ${(err as Error).message}`);
      }
    }
  } else details.push('Declined by you.');
  await db.automationExecutions.update(executionId, { status: approve ? 'approved' : 'declined', details, pendingActions: [] });
}

/** Manually test a rule now against its most recent subject (dry-run shows matches without acting). */
export async function dryRunRule(rule: AutomationRule): Promise<{ label: string; matches: boolean }[]> {
  const now = new Date();
  if (['deadline.approaching', 'project.inactive', 'review.scheduled'].includes(rule.trigger.type)) {
    return (await subjectsForTime({ ...rule, lastCheckedAt: null, lastRunAt: null }, now)).map((s) => ({ label: s.label, matches: evaluateCondition(rule.condition, s.facts) }));
  }
  if (rule.trigger.type === 'task.created' || rule.trigger.type === 'task.completed') {
    const tasks = await db.tasks.orderBy('updatedAt').reverse().limit(10).toArray();
    const out: { label: string; matches: boolean }[] = [];
    for (const t of tasks) if ((rule.trigger.type === 'task.completed') === (t.status === 'done')) out.push({ label: t.title, matches: evaluateCondition(rule.condition, await taskFacts(t)) });
    return out;
  }
  return [];
}

let started = false;
let timer: ReturnType<typeof setInterval> | null = null;
/** Starts the automation runtime once per page. */
export function startAutomation(): () => void {
  if (started) return () => undefined;
  started = true;
  const unsub = subscribe((e) => handleEvent(e));
  void runTimeTriggers();
  timer = setInterval(() => void runTimeTriggers(), 60_000);
  return () => {
    unsub();
    if (timer) clearInterval(timer);
    started = false;
  };
}
