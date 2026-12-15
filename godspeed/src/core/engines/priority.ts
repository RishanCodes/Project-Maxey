/**
 * ENGINE II — Priority Engine
 *
 * Weighted scoring: score = Σ wᵢ · fᵢ, with every factor fᵢ normalised to 0–100 and the
 * weights normalised to sum to 1. Each factor's contribution is kept so recommendations
 * can explain themselves. Pure function of the context snapshot; recalculated on demand
 * (the UI re-runs it whenever the underlying records change).
 */
import type { FactorContribution, PriorityWeights, Task } from '@/db/types';
import type { ContextSnapshot } from './context';
import { downstreamCounts, taskEdges } from './goal';
import { estimateDuration, hourSuitability, hoursKey } from './learning';
import { clamp, DAY } from '@/lib/time';

export interface PriorityResult {
  task: Task;
  score: number;
  contributions: FactorContribution[];
  estimateMinutes: number;
  estimateExplanation: string;
}

export interface Exclusion {
  task: Task;
  reason: string;
}

export interface PriorityRun {
  ranked: PriorityResult[];
  excluded: Exclusion[];
  weights: Record<keyof PriorityWeights, number>;
}

export const FACTOR_LABELS: Record<keyof PriorityWeights, string> = {
  deadline: 'Deadline urgency',
  importance: 'Importance',
  goal: 'Goal alignment',
  dependency: 'Dependency importance',
  context: 'Context suitability',
  age: 'Task age',
};

export function normaliseWeights(w: PriorityWeights): Record<keyof PriorityWeights, number> {
  const keys = Object.keys(FACTOR_LABELS) as (keyof PriorityWeights)[];
  const total = keys.reduce((a, k) => a + Math.max(0, w[k] ?? 0), 0);
  const out = {} as Record<keyof PriorityWeights, number>;
  for (const k of keys) out[k] = total > 0 ? Math.max(0, w[k] ?? 0) / total : 1 / keys.length;
  return out;
}

/** Why a task cannot be recommended right now, or null if it is eligible. */
export function exclusionReason(t: Task, ctx: ContextSnapshot): string | null {
  if (t.status === 'done') return 'Completed';
  if (t.status === 'cancelled') return 'Cancelled';
  if (ctx.blockedTaskIds.has(t.id)) {
    const blockers = t.dependsOn.map((d) => ctx.taskById.get(d)).filter((x) => x && x.status !== 'done' && x.status !== 'cancelled');
    return `Blocked by ${blockers.map((b) => `“${b!.title}”`).join(', ')}`;
  }
  if (t.availableFrom && new Date(t.availableFrom) > ctx.now) return `Not available until ${new Date(t.availableFrom).toLocaleString()}`;
  if (ctx.parentTaskIds.has(t.id)) return 'Has open subtasks (work on those instead)';
  return null;
}

/** Deadline urgency 0–100: overdue = 100; otherwise decays with effective slack days. */
export function deadlineUrgency(t: Task, now: Date, estimateMinutes: number): { value: number; note: string } {
  const boost = t.urgencyBoost ?? 0;
  if (!t.deadline) return { value: clamp(boost, 0, 100), note: boost ? `No deadline; automation raised urgency by ${boost}` : 'No deadline set' };
  const msLeft = new Date(t.deadline).getTime() - now.getTime();
  const daysLeft = msLeft / DAY;
  if (daysLeft <= 0) return { value: 100, note: 'Overdue' };
  // Work still needed eats into slack: assume ~4 focused hours are realistic per day.
  const effective = Math.max(0, daysLeft - estimateMinutes / 240);
  const base = 100 / (1 + effective / 2);
  const value = clamp(base + boost, 0, 100);
  const when = daysLeft < 1 ? `${Math.max(1, Math.round(msLeft / 3_600_000))} h` : `${daysLeft.toFixed(1)} days`;
  return { value, note: `Due in ${when}${boost ? ` (+${boost} from automation)` : ''}` };
}

export function goalAlignment(t: Task, ctx: ContextSnapshot): { value: number; note: string } {
  const goalFor = (goalId?: string | null) => (goalId ? ctx.goals.find((g) => g.id === goalId && g.status === 'active') : undefined);
  let goalId = t.links.goalId ?? null;
  let via = '';
  if (t.links.milestoneId) {
    const m = ctx.milestones.find((x) => x.id === t.links.milestoneId);
    const o = m && ctx.objectives.find((x) => x.id === m.objectiveId);
    if (o) {
      goalId = o.goalId;
      via = `milestone “${m!.title}”`;
    }
  } else if (t.links.objectiveId) {
    const o = ctx.objectives.find((x) => x.id === t.links.objectiveId);
    if (o) {
      goalId = o.goalId;
      via = `objective “${o.title}”`;
    }
  }
  if (!goalId && t.links.projectId) {
    const p = ctx.projects.find((x) => x.id === t.links.projectId);
    if (p?.goalId) {
      goalId = p.goalId;
      via = `project “${p.title}”`;
    } else if (p && p.status === 'active') return { value: 40, note: `Part of active project “${p.title}” (not linked to a goal)` };
  }
  if (!goalId && t.links.subjectId) {
    const s = ctx.subjects.find((x) => x.id === t.links.subjectId);
    if (s?.goalId) {
      goalId = s.goalId;
      via = `subject ${s.name}`;
    }
  }
  const g = goalFor(goalId);
  if (g) {
    const value = clamp(60 + (g.importance - 1) * 10, 0, 100);
    return { value, note: `Advances goal “${g.title}”${via ? ` via ${via}` : ''} (importance ${g.importance}/5)` };
  }
  if (t.links.academicRecordId) {
    const r = ctx.academicRecords.find((x) => x.id === t.links.academicRecordId);
    if (r) {
      const value = r.type === 'exam' ? 70 : r.type === 'quiz' || r.type === 'project' ? 55 : 45;
      return { value, note: `Prepares ${r.type} “${r.title}”` };
    }
  }
  if (t.links.skillNodeId) {
    const n = ctx.skillNodes.find((x) => x.id === t.links.skillNodeId);
    if (n) return { value: 45, note: `Develops skill “${n.title}”` };
  }
  return { value: 0, note: 'Not linked to a goal, project, subject or skill' };
}

export function contextSuitability(t: Task, ctx: ContextSnapshot, estimateMinutes: number): { value: number; note: string } {
  const parts: { value: number; note: string }[] = [];
  // Energy fit
  if (ctx.energy != null) {
    const need = t.energy === 'high' ? 3 : t.energy === 'medium' ? 2 : 1;
    const have = ctx.energy >= 4 ? 3 : ctx.energy === 3 ? 2 : 1;
    const value = need <= have ? (need === have ? 100 : 75) : need - have === 1 ? 35 : 5;
    parts.push({ value, note: `${t.energy} energy task, you reported ${ctx.energy}/5` });
  }
  // Learned working-hour fit
  const hour = ctx.now.getHours();
  const hs = hourSuitability(ctx.learnedByKey.get(hoursKey(t.category)), hour, ctx.prefs.learning.minObservations);
  if (hs != null && ctx.prefs.learning.enabled) parts.push({ value: hs, note: `${Math.round(hs)}% of past ${t.category} completions were within 2 h of now` });
  // Time fit with the current free window
  if (ctx.minutesUntilNextCommitment > 0) {
    const fits = estimateMinutes <= ctx.minutesUntilNextCommitment;
    const value = fits ? 100 : t.splittable ? 50 : 10;
    parts.push({ value, note: fits ? `Fits the ${ctx.minutesUntilNextCommitment} min free now` : `Needs ${estimateMinutes} min, ${ctx.minutesUntilNextCommitment} min free now` });
  }
  if (!parts.length) return { value: 50, note: 'Neutral: no energy report or usable history yet' };
  const value = parts.reduce((a, p) => a + p.value, 0) / parts.length;
  return { value, note: parts.map((p) => p.note).join('; ') };
}

export function computePriorities(ctx: ContextSnapshot, opts: { includeIds?: Set<string> } = {}): PriorityRun {
  const weights = normaliseWeights(ctx.prefs.priorityWeights);
  const open = ctx.openTasks.filter((t) => !opts.includeIds || opts.includeIds.has(t.id));
  const openIds = new Set(ctx.openTasks.map((t) => t.id));
  const downstream = downstreamCounts(taskEdges(ctx.openTasks).filter((e) => openIds.has(e.from)));
  const ranked: PriorityResult[] = [];
  const excluded: Exclusion[] = [];

  for (const t of open) {
    const reason = exclusionReason(t, ctx);
    if (reason) {
      excluded.push({ task: t, reason });
      continue;
    }
    const est = estimateDuration(t, ctx.prefs, ctx.learnedByKey);
    const dl = deadlineUrgency(t, ctx.now, est.minutes);
    const imp = { value: ((t.importance - 1) / 4) * 100, note: `Importance ${t.importance}/5` };
    const goal = goalAlignment(t, ctx);
    const waiting = downstream.get(t.id) ?? 0;
    const dep = { value: clamp(waiting * 35, 0, 100), note: waiting ? `${waiting} open task${waiting > 1 ? 's' : ''} wait on this` : 'Nothing waits on this' };
    const ctxFit = contextSuitability(t, ctx, est.minutes);
    const ageDays = (ctx.now.getTime() - new Date(t.createdAt).getTime()) / DAY;
    const age = { value: clamp((ageDays / 21) * 100, 0, 100), note: `Created ${Math.max(0, Math.floor(ageDays))} day(s) ago` };
    const raw: Record<keyof PriorityWeights, { value: number; note: string }> = { deadline: dl, importance: imp, goal, dependency: dep, context: ctxFit, age };
    const contributions: FactorContribution[] = (Object.keys(raw) as (keyof PriorityWeights)[]).map((k) => ({
      factor: k,
      raw: Math.round(raw[k].value * 10) / 10,
      weight: weights[k],
      contribution: Math.round(raw[k].value * weights[k] * 10) / 10,
      note: raw[k].note,
    }));
    const score = Math.round(contributions.reduce((a, c) => a + c.raw * c.weight, 0) * 10) / 10;
    ranked.push({ task: t, score, contributions, estimateMinutes: est.minutes, estimateExplanation: est.explanation });
  }
  ranked.sort((a, b) => b.score - a.score || (a.task.deadline ?? '9').localeCompare(b.task.deadline ?? '9') || a.task.createdAt.localeCompare(b.task.createdAt));
  return { ranked, excluded, weights };
}

/** One-line explanation of the top contributing factors. */
export function explainPriority(r: PriorityResult, top = 3): string {
  const sorted = [...r.contributions].sort((a, b) => b.contribution - a.contribution).filter((c) => c.contribution > 0).slice(0, top);
  if (!sorted.length) return `Score ${r.score}: no strong factors.`;
  return `Score ${r.score}/100, mainly from ${sorted.map((c) => `${FACTOR_LABELS[c.factor].toLowerCase()} (${c.note}, +${c.contribution})`).join('; ')}.`;
}
