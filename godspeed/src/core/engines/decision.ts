/**
 * ENGINE IV — Decision Engine
 *
 * Multi-criteria decision analysis over candidate actions (eligible tasks plus rest/recovery).
 * Hard constraints are applied first; surviving candidates are ranked by a weighted sum of
 * normalised criteria. Returns up to three recommendations, each with reasoning, alternatives,
 * the constraints that applied and the data behind it.
 */
import type { Task } from '@/db/types';
import type { ContextSnapshot } from './context';
import { computePriorities, explainPriority, FACTOR_LABELS, type PriorityResult } from './priority';
import { acceptanceKey } from './learning';
import { clamp, DAY, HOUR } from '@/lib/time';

export interface DecisionCriteria {
  priority: number;
  timeFit: number;
  energyFit: number;
  workload: number;
  preference: number;
}

export const DECISION_WEIGHTS: DecisionCriteria = { priority: 0.5, timeFit: 0.2, energyFit: 0.15, workload: 0.1, preference: 0.05 };

export interface ActionOption {
  kind: 'task' | 'rest';
  task: Task | null;
  title: string;
  estimatedMinutes: number;
  priority: number | null;
  score: number;
  criteria: DecisionCriteria;
  reasoning: string[];
  data: Record<string, unknown>;
}

export interface DecisionResult {
  recommendations: ActionOption[];
  alternatives: ActionOption[];
  constraints: string[];
  rejected: { title: string; reason: string }[];
  summary: string;
}

/** Recently rejected or postponed tasks are pushed down (not hidden) so the engine doesn't nag. */
function feedbackPenalty(t: Task, ctx: ContextSnapshot): { penalty: number; note: string | null } {
  const since = ctx.now.getTime() - 12 * HOUR;
  const recent = ctx.feedback.filter((f) => f.subject?.id === t.id && new Date(f.at).getTime() >= since);
  const rejected = recent.filter((f) => f.response === 'rejected').length;
  const postponed = ctx.recommendations.some((r) => r.subject?.id === t.id && r.status === 'postponed' && r.postponedUntil && new Date(r.postponedUntil) > ctx.now);
  if (postponed) return { penalty: 100, note: 'You postponed this recommendation' };
  if (rejected) return { penalty: 20 * rejected, note: `You declined this ${rejected} time(s) in the last 12 h` };
  return { penalty: 0, note: null };
}

export function decideNextActions(ctx: ContextSnapshot, opts: { limit?: number; availableMinutes?: number } = {}): DecisionResult {
  const limit = opts.limit ?? 3;
  const run = computePriorities(ctx);
  const constraints = [...ctx.constraints];
  const rejected: { title: string; reason: string }[] = run.excluded.map((e) => ({ title: e.task.title, reason: e.reason }));
  const inCommitment = !!ctx.currentCommitment;
  const protectedNow = ctx.currentCommitment?.source === 'protected' ? ctx.currentCommitment : null;
  // During a fixed commitment, plan for the next free window instead of "now".
  const nextWindow = inCommitment && !protectedNow ? ctx.freeWindowsToday[0] : undefined;
  const available = opts.availableMinutes ?? (ctx.minutesUntilNextCommitment > 0 ? ctx.minutesUntilNextCommitment : nextWindow ? nextWindow.minutes : 0);
  const capReached = ctx.workload.completedMinutesToday >= ctx.prefs.planning.maxFocusMinutesPerDay;
  const lowEnergy = ctx.energy != null && ctx.energy <= 2;
  const pain = !!ctx.recovery?.pain;

  if (nextWindow) constraints.push(`You're in ${ctx.currentCommitment!.title} now, so these are for your next free window at ${nextWindow.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} (${nextWindow.minutes} min).`);
  else if (available > 0) constraints.push(`${available} min free until your next commitment.`);
  else if (!inCommitment) constraints.push('No more free working time today inside your planning hours.');

  const options: ActionOption[] = [];
  // Hard constraints → filter.
  for (const r of run.ranked) {
    const t = r.task;
    if (protectedNow) {
      rejected.push({ title: t.title, reason: `Protected time (${protectedNow.title}) is active` });
      continue;
    }
    if (pain && (t.kind === 'training' || t.category === 'Athletics') && t.energy === 'high') {
      rejected.push({ title: t.title, reason: 'You reported pain today; high-intensity training is excluded' });
      continue;
    }
    if (ctx.energy === 1 && t.energy === 'high') {
      rejected.push({ title: t.title, reason: 'Needs high energy; you reported 1/5' });
      continue;
    }
    if (available > 0 && r.estimateMinutes > available && !t.splittable) {
      rejected.push({ title: t.title, reason: `Needs ${r.estimateMinutes} min in one sitting; only ${available} min free now` });
      continue;
    }
    options.push(scoreTask(r, ctx, available));
  }

  // Rest is always a valid option. Its score rises with low energy, workload and lack of work.
  const rest = restOption(ctx, { lowEnergy, capReached, protectedNow: !!protectedNow, noTasks: options.length === 0, available });
  options.push(rest);

  options.sort((a, b) => b.score - a.score);
  const recommendations = options.slice(0, limit);
  const alternatives = options.slice(limit, limit + 4);
  const top = recommendations[0];
  if (nextWindow && top && top.kind === 'task') top.reasoning.unshift(`For after ${ctx.currentCommitment!.title} (free from ${nextWindow.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}).`);
  const summary = top
    ? top.kind === 'rest'
      ? `Recommended: ${top.title}. ${top.reasoning[0] ?? ''}`
      : `Recommended next: “${top.title}” (${top.estimatedMinutes} min). ${top.reasoning[0] ?? ''}`
    : 'No options available.';
  return { recommendations, alternatives, constraints, rejected, summary };
}

function scoreTask(r: PriorityResult, ctx: ContextSnapshot, available: number): ActionOption {
  const t = r.task;
  const reasoning: string[] = [explainPriority(r)];
  const timeFit = available <= 0 ? 50 : r.estimateMinutes <= available ? clamp(100 - ((available - r.estimateMinutes) / Math.max(available, 1)) * 40, 60, 100) : t.splittable ? 45 : 0;
  if (available > 0) reasoning.push(r.estimateMinutes <= available ? `Fits in the ${available} min free window.` : `Longer than the ${available} min free window; you can start it and continue later.`);
  let energyFit = 60;
  if (ctx.energy != null) {
    const need = t.energy === 'high' ? 3 : t.energy === 'medium' ? 2 : 1;
    const have = ctx.energy >= 4 ? 3 : ctx.energy === 3 ? 2 : 1;
    energyFit = need === have ? 100 : need < have ? 70 : 25;
    reasoning.push(`Energy: task needs ${t.energy}, you reported ${ctx.energy}/5.`);
  }
  // Heavier days favour shorter tasks.
  const loadRatio = ctx.workload.completedMinutesToday / Math.max(1, ctx.prefs.planning.maxFocusMinutesPerDay);
  const workload = clamp(100 - loadRatio * (r.estimateMinutes / 60) * 50, 0, 100);
  const acc = ctx.learnedByKey.get(acceptanceKey('next_action'));
  let preference = 50;
  if (acc && acc.enabled && acc.observations >= ctx.prefs.learning.minObservations) preference = clamp(acc.value * 100, 0, 100);
  const fb = feedbackPenalty(t, ctx);
  if (fb.note) reasoning.push(`${fb.note}, so it is ranked lower.`);
  const criteria: DecisionCriteria = { priority: r.score, timeFit, energyFit, workload, preference };
  const score = clamp(
    criteria.priority * DECISION_WEIGHTS.priority +
      criteria.timeFit * DECISION_WEIGHTS.timeFit +
      criteria.energyFit * DECISION_WEIGHTS.energyFit +
      criteria.workload * DECISION_WEIGHTS.workload +
      criteria.preference * DECISION_WEIGHTS.preference -
      fb.penalty,
    0,
    100,
  );
  if (t.deadline) {
    const days = (new Date(t.deadline).getTime() - ctx.now.getTime()) / DAY;
    if (days < 0) reasoning.push('It is overdue.');
  }
  return {
    kind: 'task',
    task: t,
    title: t.title,
    estimatedMinutes: r.estimateMinutes,
    priority: r.score,
    score: Math.round(score * 10) / 10,
    criteria,
    reasoning,
    data: {
      priorityFactors: r.contributions.map((c) => ({ factor: FACTOR_LABELS[c.factor], raw: c.raw, weight: Math.round(c.weight * 100), contribution: c.contribution, note: c.note })),
      estimate: r.estimateExplanation,
      decisionCriteria: criteria,
    },
  };
}

function restOption(ctx: ContextSnapshot, s: { lowEnergy: boolean; capReached: boolean; protectedNow: boolean; noTasks: boolean; available: number }): ActionOption {
  const reasoning: string[] = [];
  let score = 20;
  if (s.protectedNow) {
    score = 95;
    reasoning.push(`${ctx.currentCommitment!.title} is protected time.`);
  }
  if (s.lowEnergy) {
    score = Math.max(score, 70);
    reasoning.push(`You reported low energy (${ctx.energy}/5).`);
  }
  if (s.capReached) {
    score = Math.max(score, 75);
    reasoning.push(`You've completed ${ctx.workload.completedMinutesToday} focused minutes today, your daily limit.`);
  }
  if (ctx.recovery?.soreness != null && ctx.recovery.soreness >= 4) {
    score = Math.max(score, 60);
    reasoning.push(`You reported soreness ${ctx.recovery.soreness}/5.`);
  }
  if (ctx.recovery?.sleepHours != null && ctx.recovery.sleepHours < 6.5) {
    score = Math.max(score, 55);
    reasoning.push(`You slept ${ctx.recovery.sleepHours} h last night.`);
  }
  if (ctx.workload.athleticLoad28dWeeklyAvg > 0 && ctx.workload.athleticLoad7d > ctx.workload.athleticLoad28dWeeklyAvg * 1.3) {
    score = Math.max(score, 55);
    reasoning.push(`Training load this week (${Math.round(ctx.workload.athleticLoad7d)}) is ${Math.round((ctx.workload.athleticLoad7d / ctx.workload.athleticLoad28dWeeklyAvg - 1) * 100)}% above your 4-week weekly average.`);
  }
  if (s.noTasks) {
    score = Math.max(score, 80);
    reasoning.push('Nothing eligible needs doing right now.');
  }
  if (!reasoning.length) reasoning.push('Rest is always a valid choice; it ranks lower now because there is suitable work and no signs you need a break.');
  const minutes = s.available > 0 ? Math.min(30, s.available) : 30;
  return {
    kind: 'rest',
    task: null,
    title: s.protectedNow ? `Enjoy ${ctx.currentCommitment!.title.toLowerCase()}` : 'Take a break or do something you enjoy',
    estimatedMinutes: minutes,
    priority: null,
    score,
    criteria: { priority: 0, timeFit: 100, energyFit: s.lowEnergy ? 100 : 50, workload: s.capReached ? 100 : 40, preference: 50 },
    reasoning,
    data: { energy: ctx.energy, completedMinutesToday: ctx.workload.completedMinutesToday, athleticLoad7d: ctx.workload.athleticLoad7d },
  };
}
