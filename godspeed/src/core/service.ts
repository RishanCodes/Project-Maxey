/**
 * GODSPEED Core service layer: runs the engines against live data, persists recommendations,
 * decision logs and feedback, and applies accepted decisions. The UI talks to Core only
 * through these functions (the engines themselves stay UI-free and pure).
 */
import { db } from '@/db/db';
import type { AppNotification, DecisionLog, EntityRef, FeedbackRecord, Recommendation, RecommendationType, Task, WeeklyReview } from '@/db/types';
import { uid } from '@/lib/id';
import { addDays, addMinutes, DAY, localDate, startOfWeek } from '@/lib/time';
import { buildContext, type ContextSnapshot } from './engines/context';
import { decideNextActions, type ActionOption, type DecisionResult } from './engines/decision';
import { proposeSchedule, type ScheduleProposal } from './engines/scheduling';
import { computePriorities } from './engines/priority';
import { acceptanceKey, estimateDuration, observeAcceptance } from './engines/learning';
import { estimationAccuracy, generateInsights } from './engines/insight';
import { logActivity } from '@/db/repo/base';
import { createTask, updateTask } from '@/db/repo/tasks';

/* ----------------------------- Records ----------------------------- */

export async function recordDecision(command: string, engine: string, summary: string, inputs: Record<string, unknown>, outputs: Record<string, unknown>, explanation: string[]): Promise<DecisionLog> {
  const log: DecisionLog = { id: uid(), at: new Date().toISOString(), command, engine, summary, inputs, outputs, explanation };
  await db.decisionLogs.add(log);
  return log;
}

export async function notify(title: string, body: string, source: AppNotification['source'] = 'core', ref: EntityRef | null = null): Promise<void> {
  await db.notifications.add({ id: uid(), at: new Date().toISOString(), title, body, source, read: false, ref });
}

function newRecommendation(p: Partial<Recommendation> & { type: RecommendationType; title: string; source: Recommendation['source'] }): Recommendation {
  const iso = new Date().toISOString();
  return {
    id: uid(),
    createdAt: iso,
    updatedAt: iso,
    subject: null,
    score: 0,
    estimatedMinutes: null,
    reasoning: [],
    constraints: [],
    data: {},
    status: 'pending',
    postponedUntil: null,
    respondedAt: null,
    ...p,
  };
}

export async function saveRecommendation(p: Parameters<typeof newRecommendation>[0]): Promise<Recommendation> {
  const r = newRecommendation(p);
  await db.recommendations.add(r);
  return r;
}

/** Plain-data version of a proposal (ISO strings) for storage and backups. */
export interface StoredProposal extends Omit<ScheduleProposal, 'blocks' | 'conflicts'> {
  blocks: (Omit<ScheduleProposal['blocks'][number], 'start' | 'end'> & { start: string; end: string })[];
  conflicts: { description: string; severity: string; overlapMinutes: number }[];
}

export function serialiseProposal(p: ScheduleProposal): StoredProposal {
  return {
    ...p,
    blocks: p.blocks.map((b) => ({ ...b, start: b.start.toISOString(), end: b.end.toISOString() })),
    conflicts: p.conflicts.map((c) => ({ description: c.description, severity: c.severity, overlapMinutes: c.overlapMinutes })),
  };
}

/* ---------------------------- Next action --------------------------- */

export interface NextActionRun {
  result: DecisionResult;
  recommendations: Recommendation[];
}

export async function findNextAction(opts: { persist?: boolean; ctx?: ContextSnapshot } = {}): Promise<NextActionRun> {
  const ctx = opts.ctx ?? (await buildContext());
  const result = decideNextActions(ctx);
  if (opts.persist === false) return { result, recommendations: [] };
  // Expire previous pending next-action recommendations so only the latest set is actionable.
  const pending = await db.recommendations.where('status').equals('pending').filter((r) => r.type === 'next_action' || r.type === 'rest').toArray();
  const iso = new Date().toISOString();
  for (const p of pending) await db.recommendations.update(p.id, { status: 'expired', updatedAt: iso });
  const recs: Recommendation[] = [];
  for (const opt of result.recommendations) recs.push(await saveRecommendation(optionToRec(opt, result)));
  await recordDecision(
    'Find my next action',
    'Decision',
    result.summary,
    { now: ctx.now.toISOString(), energy: ctx.energy, freeMinutesNow: ctx.minutesUntilNextCommitment, openTasks: ctx.openTasks.length },
    { recommendations: result.recommendations.map((r) => ({ title: r.title, score: r.score })), excluded: result.rejected.length },
    [...result.constraints, ...(result.recommendations[0]?.reasoning ?? [])],
  );
  return { result, recommendations: recs };
}

function optionToRec(opt: ActionOption, result: DecisionResult): Parameters<typeof newRecommendation>[0] {
  return {
    type: opt.kind === 'rest' ? 'rest' : 'next_action',
    title: opt.title,
    source: 'decision',
    subject: opt.task ? { type: 'task', id: opt.task.id } : null,
    score: opt.score,
    estimatedMinutes: opt.estimatedMinutes,
    reasoning: opt.reasoning,
    constraints: result.constraints,
    data: { ...opt.data, priority: opt.priority, criteria: opt.criteria, alternatives: result.alternatives.map((a) => ({ title: a.title, score: a.score, taskId: a.task?.id ?? null })) },
  };
}

/* ----------------------------- Planning ----------------------------- */

export async function generatePlan(days: number, opts: { from?: Date; persist?: boolean; label?: string; depth?: number } = {}): Promise<{ proposal: ScheduleProposal; recommendation: Recommendation | null }> {
  const ctx = await buildContext();
  const proposal = proposeSchedule(ctx, { days, from: opts.from });
  if (opts.persist === false) return { proposal, recommendation: null };
  const label = opts.label ?? (days === 1 ? "Today's plan" : days === 7 ? 'Plan for the week' : `Plan for ${days} days`);
  // Supersede older pending schedule proposals.
  const older = await db.recommendations.where('status').equals('pending').filter((r) => r.type === 'schedule').toArray();
  for (const o of older) await db.recommendations.update(o.id, { status: 'expired', updatedAt: new Date().toISOString() });
  const recommendation = await saveRecommendation({
    type: 'schedule',
    title: label,
    source: 'scheduling',
    score: 0,
    estimatedMinutes: proposal.blocks.reduce((a, b) => a + (b.end.getTime() - b.start.getTime()) / 60000, 0),
    reasoning: proposal.explanation,
    constraints: [...proposal.existingConflicts, ...proposal.conflicts.map((c) => c.description)],
    data: { proposal: serialiseProposal(proposal), days },
  });
  await recordDecision(label, 'Scheduling', `${proposal.blocks.length} blocks placed, ${proposal.unscheduled.length} unplaced`, { days, from: proposal.from }, { blocks: proposal.blocks.length, unscheduled: proposal.unscheduled.length, backtracks: proposal.backtracks }, proposal.explanation);
  return { proposal, recommendation };
}

/** Writes an accepted proposal to tasks. Tasks in the period that weren't placed are unscheduled. */
export async function applySchedule(p: StoredProposal | ScheduleProposal): Promise<number> {
  const byTask = new Map<string, { start: string; end: string }[]>();
  for (const b of p.blocks) {
    const arr = byTask.get(b.taskId) ?? [];
    arr.push({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() });
    byTask.set(b.taskId, arr);
  }
  const from = new Date(p.from);
  const to = new Date(p.to);
  let changed = 0;
  await db.transaction('rw', db.tasks, db.activityLogs, async () => {
    for (const [taskId, blocks] of byTask) {
      blocks.sort((a, b) => a.start.localeCompare(b.start));
      await db.tasks.update(taskId, { scheduledStart: blocks[0].start, scheduledEnd: blocks[blocks.length - 1].end, scheduledBlocks: blocks.length > 1 ? blocks : [], updatedAt: new Date().toISOString() });
      changed++;
    }
    for (const u of p.unscheduled) {
      const t = await db.tasks.get(u.taskId);
      if (t?.scheduledStart && new Date(t.scheduledStart) >= from && new Date(t.scheduledStart) < to) {
        await db.tasks.update(t.id, { scheduledStart: null, scheduledEnd: null, scheduledBlocks: [] });
        changed++;
      }
    }
    await logActivity('core', 'schedule.applied', `Applied a schedule: ${byTask.size} tasks placed`);
  });
  return changed;
}

/* --------------------------- Study sessions -------------------------- */

/** Suggests a study session for an academic record: duration from history, slot from the Scheduling Engine. */
export async function recommendStudySession(recordId: string, depth = 0): Promise<Recommendation | null> {
  const ctx = await buildContext();
  const rec = ctx.academicRecords.find((r) => r.id === recordId);
  if (!rec) return null;
  const subject = ctx.subjects.find((s) => s.id === rec.subjectId);
  const studied = ctx.tasks.filter((t) => t.links.academicRecordId === rec.id && t.status === 'done').reduce((a, t) => a + (t.actualMinutes ?? 0), 0);
  const planned = ctx.tasks.filter((t) => t.links.academicRecordId === rec.id && t.status !== 'done' && t.status !== 'cancelled');
  const plannedMinutes = planned.reduce((a, t) => a + (t.estimateMinutes ?? 0), 0);
  const totalNeed = rec.estimateMinutes ?? (rec.type === 'exam' ? 120 + rec.difficulty * 60 : 45 + rec.difficulty * 15);
  const remaining = Math.max(0, totalNeed - studied - plannedMinutes);
  if (remaining <= 0) return null;
  const category = subject?.name ?? 'School';
  const probe = estimateDuration({ estimateMinutes: Math.min(remaining, 60), category, kind: 'study', actualMinutes: null, timeLogs: [] }, ctx.prefs, ctx.learnedByKey);
  const session = Math.max(20, Math.min(probe.minutes, 90));
  // Find a slot with a hypothetical task using the real Scheduling Engine.
  const fake: Task = {
    id: '__probe__',
    createdAt: ctx.now.toISOString(),
    updatedAt: ctx.now.toISOString(),
    title: `Study: ${rec.title}`,
    notes: '',
    status: 'todo',
    kind: 'study',
    importance: 4,
    energy: 'medium',
    category,
    tags: [],
    estimateMinutes: session,
    actualMinutes: null,
    timeLogs: [],
    deadline: rec.dueAt,
    availableFrom: null,
    scheduledStart: null,
    scheduledEnd: null,
    scheduledBlocks: [],
    splittable: false,
    dependsOn: [],
    parentId: null,
    links: { subjectId: rec.subjectId, academicRecordId: rec.id },
    routineId: null,
    occurrenceDate: null,
    postponeCount: 0,
    urgencyBoost: 0,
    completedAt: null,
    order: 0,
  };
  const probeCtx: ContextSnapshot = { ...ctx, tasks: [...ctx.tasks, fake], openTasks: [...ctx.openTasks, fake], taskById: new Map([...ctx.taskById, [fake.id, fake]]) };
  const daysUntil = rec.dueAt ? Math.max(1, Math.min(14, Math.ceil((new Date(rec.dueAt).getTime() - ctx.now.getTime()) / DAY))) : 7;
  const plan = proposeSchedule(probeCtx, { days: daysUntil });
  const slot = plan.blocks.find((b) => b.taskId === fake.id);
  const reasoning = [
    `${rec.type === 'exam' ? 'Exam' : 'Assignment'} “${rec.title}”${rec.dueAt ? ` is due ${new Date(rec.dueAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}.`,
    `Estimated total need ${totalNeed} min${rec.estimateMinutes ? ' (your estimate)' : ` (default for difficulty ${rec.difficulty}/5)`}; ${studied} min studied and ${plannedMinutes} min already planned.`,
    probe.explanation,
    slot ? `First suitable free window: ${slot.start.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : 'No free window fits before the deadline; consider freeing time.',
  ];
  return saveRecommendation({
    type: 'study_session',
    title: `Study ${session} min for ${rec.title}`,
    source: depth > 0 ? 'automation' : 'decision',
    subject: { type: 'academicRecord', id: rec.id },
    score: 0,
    estimatedMinutes: session,
    reasoning,
    constraints: [],
    data: { recordId: rec.id, subjectId: rec.subjectId, minutes: session, slot: slot ? { start: slot.start.toISOString(), end: slot.end.toISOString() } : null, remaining },
  });
}

/* ------------------------------ Responses ----------------------------- */

export type Response = 'accepted' | 'rejected' | 'postponed' | 'overridden';

export async function respondToRecommendation(id: string, response: Response, opts: { reason?: string; until?: Date; overrideTaskId?: string } = {}): Promise<void> {
  const rec = await db.recommendations.get(id);
  if (!rec || rec.status !== 'pending') return;
  const now = new Date();
  const iso = now.toISOString();
  const prefs = await db.preferences.get('prefs');
  let category: string | null = null;
  if (rec.subject?.type === 'task') category = (await db.tasks.get(rec.subject.id))?.category ?? null;
  const fb: FeedbackRecord = {
    id: uid(),
    at: iso,
    recommendationId: id,
    subject: response === 'overridden' && opts.overrideTaskId ? { type: 'task', id: opts.overrideTaskId } : rec.subject,
    response,
    reason: opts.reason ?? '',
    context: { hour: now.getHours(), weekday: now.getDay(), category, energy: prefs?.energy?.date === localDate(now) ? String(prefs.energy.level) : null },
  };
  await db.transaction('rw', db.recommendations, db.feedback, db.learnedPreferences, async () => {
    await db.recommendations.update(id, { status: response, respondedAt: iso, updatedAt: iso, postponedUntil: response === 'postponed' ? (opts.until ?? addMinutes(now, 120)).toISOString() : null });
    await db.feedback.add(fb);
    if (prefs?.learning.enabled !== false) {
      const k = acceptanceKey(rec.type);
      await db.learnedPreferences.put(observeAcceptance(await db.learnedPreferences.get(k), rec.type, response, iso));
    }
  });
  // Effects of accepting.
  if (response === 'accepted') {
    if (rec.type === 'next_action' && rec.subject?.type === 'task') await startTask(rec.subject.id, rec.estimatedMinutes ?? 30);
    else if (rec.type === 'schedule' && rec.data.proposal) await applySchedule(rec.data.proposal as StoredProposal);
    else if (rec.type === 'study_session') {
      const d = rec.data as { recordId: string; subjectId: string; minutes: number; slot: { start: string; end: string } | null };
      const r = await db.academicRecords.get(d.recordId);
      const s = await db.subjects.get(d.subjectId);
      await createTask({
        title: `Study: ${r?.title ?? 'session'}`,
        kind: 'study',
        category: s?.name ?? 'School',
        importance: r?.type === 'exam' ? 4 : 3,
        estimateMinutes: d.minutes,
        deadline: r?.dueAt ?? null,
        scheduledStart: d.slot?.start ?? null,
        scheduledEnd: d.slot?.end ?? null,
        splittable: false,
        links: { subjectId: d.subjectId, academicRecordId: d.recordId },
      });
    } else if (rec.type === 'review') {
      await createTask({ title: rec.title, kind: 'review', category: 'Personal', importance: 3, estimateMinutes: 20, deadline: addDays(now, 2).toISOString(), links: (rec.data.links as Task['links']) ?? {} });
    }
  } else if (response === 'overridden' && opts.overrideTaskId) {
    const t = await db.tasks.get(opts.overrideTaskId);
    if (t) await startTask(t.id, t.estimateMinutes ?? 30);
  }
  await logActivity('core', `recommendation.${response}`, `${response[0].toUpperCase()}${response.slice(1)} recommendation “${rec.title}”`, rec.subject);
}

async function startTask(taskId: string, minutes: number) {
  const now = new Date();
  await updateTask(taskId, { status: 'in_progress', scheduledStart: now.toISOString(), scheduledEnd: addMinutes(now, minutes).toISOString(), scheduledBlocks: [] }, { silent: true });
}

/* ---------------------------- Weekly review --------------------------- */

export async function generateWeeklyReview(now = new Date(), opts: { previousWeek?: boolean } = {}): Promise<WeeklyReview> {
  const ctx = await buildContext(now);
  const ws = opts.previousWeek ? addDays(startOfWeek(now), -7) : startOfWeek(now);
  const we = addDays(ws, 7);
  const inWeek = (iso: string | null) => !!iso && new Date(iso) >= ws && new Date(iso) < we;
  const done = ctx.tasks.filter((t) => t.status === 'done' && inWeek(t.completedAt));
  const focus = done.reduce((a, t) => a + (t.actualMinutes ?? 0), 0);
  const study = done.filter((t) => t.kind === 'study').reduce((a, t) => a + (t.actualMinutes ?? 0), 0);
  const ath = ctx.athleticSessions.filter((s) => s.date >= localDate(ws) && s.date < localDate(we));
  const games = ctx.gameRecords.filter((g) => g.date >= localDate(ws) && g.date < localDate(we));
  const milestones = ctx.milestones.filter((m) => inWeek(m.completedAt));
  const mastered = ctx.skillNodes.filter((n) => inWeek(n.masteredAt));
  const journal = await db.journalEntries.where('date').between(localDate(ws), localDate(we), true, false).count();
  const deadlines = ctx.tasks.filter((t) => t.deadline && inWeek(t.deadline));
  const onTime = deadlines.filter((t) => t.status === 'done' && t.completedAt! <= t.deadline!).length;
  const est = estimationAccuracy(done, () => 'all', 100)[0];
  const stats: Record<string, number> = {
    tasksCompleted: done.length,
    focusMinutes: focus,
    studyMinutes: study,
    athleticSessions: ath.length,
    athleticMinutes: ath.reduce((a, s) => a + s.durationMinutes, 0),
    games: games.length,
    milestonesCompleted: milestones.length,
    skillsMastered: mastered.length,
    journalEntries: journal,
    deadlinesInWeek: deadlines.length,
    deadlinesMetOnTime: onTime,
  };
  if (est) stats.estimateRatio = Math.round(est.ratio * 100) / 100;
  const highlights: string[] = [];
  if (milestones.length) highlights.push(`Milestones reached: ${milestones.map((m) => m.title).join(', ')}.`);
  if (mastered.length) highlights.push(`Skills mastered: ${mastered.map((m) => m.title).join(', ')}.`);
  if (done.length) highlights.push(`Completed ${done.length} task${done.length === 1 ? '' : 's'}${focus ? ` with ${focus} logged minutes` : ''}.`);
  if (ath.length) highlights.push(`${ath.length} athletic session${ath.length === 1 ? '' : 's'} (${stats.athleticMinutes} min)${games.length ? ` and ${games.length} game${games.length === 1 ? '' : 's'}` : ''}.`);
  const concerns: string[] = [];
  const overdue = ctx.openTasks.filter((t) => t.deadline && new Date(t.deadline) < now);
  if (overdue.length) concerns.push(`${overdue.length} overdue task${overdue.length === 1 ? '' : 's'}: ${overdue.slice(0, 3).map((t) => t.title).join(', ')}.`);
  if (deadlines.length && onTime < deadlines.filter((t) => t.status === 'done').length) concerns.push(`${deadlines.filter((t) => t.status === 'done').length - onTime} task(s) finished after their deadline.`);
  for (const i of generateInsights(ctx)) if (i.tone === 'warning' && (i.area === 'projects' || i.id === 'workload')) concerns.push(i.text);
  const existing = await db.weeklyReviews.where('weekStart').equals(localDate(ws)).first();
  const review: WeeklyReview = { id: existing?.id ?? uid(), createdAt: new Date().toISOString(), weekStart: localDate(ws), stats, highlights, concerns, userNotes: existing?.userNotes ?? '' };
  await db.weeklyReviews.put(review);
  await logActivity('core', 'review.generated', `Generated weekly review for week of ${localDate(ws)}`);
  return review;
}

/* ------------------------- Priority snapshot ------------------------- */

export async function recalculatePriorities(command = 'Recalculate priorities'): Promise<DecisionLog> {
  const ctx = await buildContext();
  const run = computePriorities(ctx);
  return recordDecision(
    command,
    'Priority',
    `Ranked ${run.ranked.length} tasks; excluded ${run.excluded.length}`,
    { weights: run.weights },
    { top: run.ranked.slice(0, 10).map((r) => ({ title: r.task.title, score: r.score })), excluded: run.excluded.map((e) => ({ title: e.task.title, reason: e.reason })) },
    run.ranked.slice(0, 3).map((r) => `${r.task.title}: ${r.score}`),
  );
}

/** Persists a live Decision Engine option as a recommendation and records the user's response to it. */
export async function respondToOption(opt: ActionOption, result: DecisionResult, response: Response, opts: { until?: Date; reason?: string } = {}): Promise<void> {
  const rec = await saveRecommendation(optionToRec(opt, result));
  await recordDecision('Next action (Command Centre)', 'Decision', `${response}: ${opt.title}`, {}, { score: opt.score }, opt.reasoning);
  await respondToRecommendation(rec.id, response, opts);
}
