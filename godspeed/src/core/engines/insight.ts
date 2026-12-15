/**
 * ENGINE VII — Insight Engine
 *
 * Statistical analysis of recorded history. Every insight is produced from a template filled
 * with calculated values and labelled as an observed **fact** or a tentative **pattern**.
 * Minimum sample sizes are enforced; no causal claims are made.
 */
import type { ProgressSnapshot, Task } from '@/db/types';
import type { ContextSnapshot } from './context';
import { freeWindowsOn } from './context';
import { findBottlenecks } from './goal';
import { expandEvents, expandProtected, findConflicts } from '../calendar';
import { addDays, DAY, localDate, round, startOfDay, startOfWeek } from '@/lib/time';
import { mean } from '@/lib/utils';

export type InsightKind = 'fact' | 'pattern';
export type InsightTone = 'info' | 'positive' | 'warning';

export interface Insight {
  id: string;
  kind: InsightKind;
  tone: InsightTone;
  area: 'planner' | 'objectives' | 'projects' | 'academics' | 'athletics' | 'skills' | 'core';
  title: string;
  text: string;
  data: Record<string, number | string>;
}

export function rollingAverage(values: number[], window: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const slice = values.slice(Math.max(0, i - window + 1), i + 1);
    out.push(slice.reduce((a, b) => a + b, 0) / slice.length);
  }
  return out;
}

/** Least-squares slope per step. */
export function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const xs = values.map((_, i) => i);
  const mx = (n - 1) / 2;
  const my = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (values[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

export type Trend = 'up' | 'down' | 'flat';
export function trendOf(values: number[], tolerance = 0.05): Trend {
  if (values.length < 3) return 'flat';
  const m = Math.abs(mean(values) ?? 0) || 1;
  const slope = linearSlope(values);
  if (slope / m > tolerance) return 'up';
  if (slope / m < -tolerance) return 'down';
  return 'flat';
}

export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

/** Completed tasks per local day for the last `days` days (oldest first). */
export function dailyCompletions(tasks: Task[], now: Date, days: number): { date: string; count: number; minutes: number }[] {
  const out: { date: string; count: number; minutes: number }[] = [];
  const byDay = new Map<string, { count: number; minutes: number }>();
  for (const t of tasks) {
    if (t.status !== 'done' || !t.completedAt) continue;
    const d = localDate(t.completedAt);
    const cur = byDay.get(d) ?? { count: 0, minutes: 0 };
    cur.count++;
    cur.minutes += t.actualMinutes ?? 0;
    byDay.set(d, cur);
  }
  for (let i = days - 1; i >= 0; i--) {
    const d = localDate(addDays(now, -i));
    out.push({ date: d, ...(byDay.get(d) ?? { count: 0, minutes: 0 }) });
  }
  return out;
}

export interface EstimationStat {
  group: string;
  count: number;
  avgEstimate: number;
  avgActual: number;
  /** Mean absolute percentage error. */
  mape: number;
  ratio: number;
}

/** Estimation accuracy per category from completed tasks with both an estimate and actual time. */
export function estimationAccuracy(tasks: Task[], groupBy: (t: Task) => string = (t) => t.category, lastN = 10): EstimationStat[] {
  const done = tasks
    .filter((t) => t.status === 'done' && t.estimateMinutes && t.actualMinutes && t.completedAt)
    .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!));
  const groups = new Map<string, Task[]>();
  for (const t of done) {
    const g = groupBy(t);
    const arr = groups.get(g) ?? [];
    if (arr.length < lastN) arr.push(t);
    groups.set(g, arr);
  }
  return [...groups.entries()].map(([group, ts]) => {
    const est = ts.map((t) => t.estimateMinutes!);
    const act = ts.map((t) => t.actualMinutes!);
    const avgEstimate = mean(est)!;
    const avgActual = mean(act)!;
    const mape = mean(ts.map((t) => Math.abs(t.actualMinutes! - t.estimateMinutes!) / t.estimateMinutes!))! * 100;
    return { group, count: ts.length, avgEstimate, avgActual, mape, ratio: avgActual / avgEstimate };
  });
}

/** Scheduling accuracy: completed tasks that had a schedule, finished on the scheduled day. */
export function schedulingAccuracy(tasks: Task[]): { scheduled: number; onDay: number; late: number; rate: number | null } {
  const sched = tasks.filter((t) => t.status === 'done' && t.completedAt && t.scheduledStart);
  const onDay = sched.filter((t) => localDate(t.completedAt!) === localDate(t.scheduledStart!)).length;
  const late = sched.filter((t) => localDate(t.completedAt!) > localDate(t.scheduledStart!)).length;
  return { scheduled: sched.length, onDay, late, rate: sched.length ? onDay / sched.length : null };
}

/** Deadline adherence: completed tasks with deadlines finished on time. */
export function deadlineAdherence(tasks: Task[]): { total: number; onTime: number; rate: number | null } {
  const ts = tasks.filter((t) => t.status === 'done' && t.deadline && t.completedAt);
  const onTime = ts.filter((t) => t.completedAt! <= t.deadline!).length;
  return { total: ts.length, onTime, rate: ts.length ? onTime / ts.length : null };
}

export function weightedGrade(records: { gradeCategory: string; score: number | null; maxScore: number | null }[], weights: { category: string; weight: number }[]): number | null {
  const graded = records.filter((r) => r.score != null && r.maxScore);
  if (!graded.length) return null;
  if (!weights.length) {
    const s = graded.reduce((a, r) => a + r.score!, 0);
    const m = graded.reduce((a, r) => a + r.maxScore!, 0);
    return (s / m) * 100;
  }
  let total = 0;
  let wsum = 0;
  for (const w of weights) {
    const inCat = graded.filter((r) => r.gradeCategory === w.category);
    if (!inCat.length) continue;
    const pct = (inCat.reduce((a, r) => a + r.score!, 0) / inCat.reduce((a, r) => a + r.maxScore!, 0)) * 100;
    total += pct * w.weight;
    wsum += w.weight;
  }
  return wsum ? total / wsum : null;
}

export function generateInsights(ctx: ContextSnapshot, snapshots: ProgressSnapshot[] = []): Insight[] {
  const out: Insight[] = [];
  const now = ctx.now;

  // Duration estimation accuracy per category (≥ 3 observations).
  for (const s of estimationAccuracy(ctx.tasks)) {
    if (s.count < 3) continue;
    const diff = Math.round((s.ratio - 1) * 100);
    if (Math.abs(diff) < 15) {
      out.push({ id: `est-${s.group}`, kind: 'fact', tone: 'positive', area: 'planner', title: `${s.group} estimates are accurate`, text: `Your last ${s.count} ${s.group} tasks averaged ${Math.round(s.avgActual)} min against estimates of ${Math.round(s.avgEstimate)} min.`, data: { count: s.count, avgActual: round(s.avgActual), avgEstimate: round(s.avgEstimate) } });
    } else {
      out.push({ id: `est-${s.group}`, kind: 'fact', tone: 'warning', area: 'planner', title: `${s.group} tasks take ${diff > 0 ? 'longer' : 'less time'} than estimated`, text: `Your last ${s.count} ${s.group} tasks took an average of ${Math.round(s.avgActual)} minutes, compared with your original estimate of ${Math.round(s.avgEstimate)} minutes.`, data: { count: s.count, avgActual: round(s.avgActual), avgEstimate: round(s.avgEstimate), diffPct: diff } });
    }
  }

  // Period comparison: tasks completed this week vs last week.
  const wk = startOfWeek(now);
  const prevWk = addDays(wk, -7);
  const doneIn = (a: Date, b: Date) => ctx.tasks.filter((t) => t.status === 'done' && t.completedAt && new Date(t.completedAt) >= a && new Date(t.completedAt) < b);
  const thisWeek = doneIn(wk, addDays(wk, 7)).length;
  const lastWeekSamePoint = doneIn(prevWk, new Date(prevWk.getTime() + (now.getTime() - wk.getTime()))).length;
  const lastWeekTotal = doneIn(prevWk, wk).length;
  if (thisWeek + lastWeekTotal >= 3) {
    const pc = percentChange(thisWeek, lastWeekSamePoint);
    out.push({
      id: 'week-compare',
      kind: 'fact',
      tone: 'info',
      area: 'planner',
      title: 'This week so far',
      text: `You've completed ${thisWeek} task${thisWeek === 1 ? '' : 's'} this week, compared with ${lastWeekSamePoint} by the same point last week${pc != null ? ` (${pc >= 0 ? '+' : ''}${Math.round(pc)}%)` : ''}. Last week's total was ${lastWeekTotal}.`,
      data: { thisWeek, lastWeekSamePoint, lastWeekTotal },
    });
  }

  // Completion trend over 4 weeks (pattern).
  const weekly: number[] = [];
  for (let i = 4; i >= 1; i--) weekly.push(doneIn(addDays(wk, -7 * i), addDays(wk, -7 * (i - 1))).length);
  if (weekly.reduce((a, b) => a + b, 0) >= 8) {
    const tr = trendOf(weekly);
    if (tr !== 'flat')
      out.push({ id: 'completion-trend', kind: 'pattern', tone: tr === 'up' ? 'positive' : 'info', area: 'planner', title: `Completions trending ${tr}`, text: `Weekly completed tasks over the last four full weeks: ${weekly.join(', ')}. This looks like an ${tr === 'up' ? 'upward' : 'downward'} trend, though four weeks is a short window.`, data: { weeks: weekly.join(',') } });
  }

  // Workload: next 7 days, scheduled + deadline work vs free time.
  const horizon = addDays(startOfDay(now), 7);
  const dueSoon = ctx.openTasks.filter((t) => t.deadline && new Date(t.deadline) < horizon && new Date(t.deadline) >= now);
  const dueMinutes = dueSoon.reduce((a, t) => a + (t.estimateMinutes ?? ctx.prefs.planning.defaultTaskMinutes), 0);
  let free = 0;
  for (let d = 0; d < 7; d++) free += freeWindowsOn(addDays(now, d), ctx, d === 0 ? now : undefined).reduce((a, w) => a + w.minutes, 0);
  if (dueSoon.length) {
    const ratio = free ? dueMinutes / free : Infinity;
    out.push({
      id: 'workload',
      kind: 'fact',
      tone: ratio > 0.8 ? 'warning' : 'info',
      area: 'planner',
      title: ratio > 0.8 ? 'Heavy week ahead' : 'Week ahead',
      text: `${dueSoon.length} task${dueSoon.length === 1 ? '' : 's'} due in the next 7 days need about ${Math.round(dueMinutes / 60 * 10) / 10} h of estimated work; you have about ${Math.round(free / 60)} h of free time in your planning hours (${free ? Math.round(ratio * 100) : '—'}%).`,
      data: { dueCount: dueSoon.length, dueMinutes, freeMinutes: free },
    });
  }
  const overdue = ctx.openTasks.filter((t) => t.deadline && new Date(t.deadline) < now);
  if (overdue.length) out.push({ id: 'overdue', kind: 'fact', tone: 'warning', area: 'planner', title: `${overdue.length} overdue task${overdue.length === 1 ? '' : 's'}`, text: `Overdue: ${overdue.slice(0, 4).map((t) => `“${t.title}”`).join(', ')}${overdue.length > 4 ? ` and ${overdue.length - 4} more` : ''}.`, data: { count: overdue.length } });

  // Scheduling conflicts next 7 days.
  const occ = [...expandEvents(ctx.events, startOfDay(now), horizon), ...expandProtected(ctx.prefs.protectedTime, startOfDay(now), horizon)];
  const conflicts = findConflicts(occ.filter((o) => !(o.kind === 'block' && o.flexible))).filter((c) => c.severity === 'hard');
  if (conflicts.length) out.push({ id: 'conflicts', kind: 'fact', tone: 'warning', area: 'planner', title: `${conflicts.length} calendar conflict${conflicts.length === 1 ? '' : 's'} this week`, text: conflicts[0].description + (conflicts.length > 1 ? ` (+${conflicts.length - 1} more)` : ''), data: { count: conflicts.length } });

  // Scheduling accuracy.
  const sa = schedulingAccuracy(ctx.tasks);
  if (sa.scheduled >= 5 && sa.rate != null)
    out.push({ id: 'sched-accuracy', kind: 'fact', tone: sa.rate >= 0.7 ? 'positive' : 'info', area: 'planner', title: 'Schedule follow-through', text: `${sa.onDay} of ${sa.scheduled} scheduled tasks (${Math.round(sa.rate * 100)}%) were completed on their scheduled day.`, data: { ...sa, rate: round(sa.rate * 100) } });

  // Project inactivity.
  for (const p of ctx.projects) {
    if (p.status !== 'active') continue;
    const idle = (now.getTime() - new Date(p.lastActivityAt).getTime()) / DAY;
    if (idle >= 14) out.push({ id: `idle-${p.id}`, kind: 'fact', tone: 'warning', area: 'projects', title: `“${p.title}” is inactive`, text: `No activity on “${p.title}” for ${Math.floor(idle)} days.`, data: { days: Math.floor(idle) } });
  }

  // Goal progression from snapshots (needs ≥ 2 points ≥ 7 days apart).
  for (const g of ctx.goals) {
    if (g.status !== 'active') continue;
    const snaps = snapshots.filter((s) => s.entityType === 'goal' && s.entityId === g.id).sort((a, b) => a.date.localeCompare(b.date));
    const cur = ctx.goalProgress.get(g.id)?.value;
    if (snaps.length < 2 || cur == null) continue;
    const twoWeeksAgo = localDate(addDays(now, -14));
    const past = [...snaps].reverse().find((s) => s.date <= twoWeeksAgo) ?? snaps[0];
    const span = (now.getTime() - new Date(past.date).getTime()) / DAY;
    if (span < 7) continue;
    const delta = cur - past.value;
    out.push({
      id: `goal-${g.id}`,
      kind: 'fact',
      tone: delta > 0 ? 'positive' : 'info',
      area: 'objectives',
      title: delta > 0 ? `Progress on “${g.title}”` : `“${g.title}” hasn't moved`,
      text: delta > 0 ? `“${g.title}” went from ${Math.round(past.value)}% to ${Math.round(cur)}% over ${Math.round(span)} days.` : `“${g.title}” has stayed at ${Math.round(cur)}% for ${Math.round(span)} days.`,
      data: { from: round(past.value), to: round(cur), days: Math.round(span) },
    });
    if (delta > 0 && g.targetDate) {
      const rate = delta / span;
      const daysLeft = (new Date(g.targetDate).getTime() - now.getTime()) / DAY;
      const projected = cur + rate * daysLeft;
      if (daysLeft > 0)
        out.push({ id: `goal-proj-${g.id}`, kind: 'pattern', tone: projected >= 100 ? 'positive' : 'warning', area: 'objectives', title: `“${g.title}” projection`, text: `If the recent pace (${round(rate * 7, 1)} points/week) continued, “${g.title}” would reach about ${Math.min(100, Math.round(projected))}% by its target date. Pace often changes, so treat this as a rough guide.`, data: { projected: Math.round(projected) } });
    }
  }

  // Bottlenecks.
  const bn = findBottlenecks(ctx.tasks, 1)[0];
  if (bn && bn.blockedCount >= 2) out.push({ id: `bottleneck-${bn.task.id}`, kind: 'fact', tone: 'warning', area: 'objectives', title: 'Bottleneck', text: `${bn.blockedCount} tasks are waiting on “${bn.task.title}”.`, data: { count: bn.blockedCount } });

  // Academics: subject average vs target.
  for (const s of ctx.subjects) {
    const recs = ctx.academicRecords.filter((r) => r.subjectId === s.id);
    const graded = recs.filter((r) => r.score != null && r.maxScore);
    if (graded.length < 2) continue;
    const g = weightedGrade(recs, s.weights);
    if (g == null) continue;
    const below = s.targetPercent != null && g < s.targetPercent;
    out.push({ id: `grade-${s.id}`, kind: 'fact', tone: below ? 'warning' : 'positive', area: 'academics', title: `${s.name}: ${round(g, 1)}%`, text: `Weighted average across ${graded.length} graded items is ${round(g, 1)}%${s.targetPercent != null ? `, ${below ? 'below' : 'at or above'} your target of ${s.targetPercent}%` : ''}.`, data: { grade: round(g, 1), count: graded.length } });
  }
  const examsSoon = ctx.academicRecords.filter((r) => r.type === 'exam' && r.dueAt && new Date(r.dueAt) > now && new Date(r.dueAt) < addDays(now, 10) && r.status !== 'graded');
  for (const ex of examsSoon) {
    const studyDone = ctx.tasks.filter((t) => t.links.academicRecordId === ex.id && t.status === 'done').reduce((a, t) => a + (t.actualMinutes ?? 0), 0);
    const planned = ctx.tasks.filter((t) => t.links.academicRecordId === ex.id && t.status !== 'done' && t.status !== 'cancelled').length;
    const subj = ctx.subjects.find((s) => s.id === ex.subjectId);
    out.push({ id: `exam-${ex.id}`, kind: 'fact', tone: planned || studyDone ? 'info' : 'warning', area: 'academics', title: `${subj?.name ?? ''} exam ${Math.ceil((new Date(ex.dueAt!).getTime() - now.getTime()) / DAY)} days away`, text: `“${ex.title}”: ${studyDone} min studied so far, ${planned} study session${planned === 1 ? '' : 's'} planned.${!planned && !studyDone ? ' Use “Plan study sessions” to schedule some.' : ''}`, data: { studyDone, planned } });
  }

  // Athletics: training load comparison (fact) — only with ≥ 4 weeks of history.
  const firstSession = ctx.athleticSessions.map((s) => s.date).sort()[0];
  if (firstSession && (now.getTime() - new Date(firstSession).getTime()) / DAY >= 21 && ctx.workload.athleticLoad28dWeeklyAvg > 0) {
    const pc = percentChange(ctx.workload.athleticLoad7d, ctx.workload.athleticLoad28dWeeklyAvg)!;
    out.push({ id: 'ath-load', kind: 'fact', tone: pc > 30 ? 'warning' : 'info', area: 'athletics', title: 'Training load', text: `Your 7-day training load (minutes × RPE) is ${Math.round(ctx.workload.athleticLoad7d)}, ${pc >= 0 ? `${Math.round(pc)}% above` : `${Math.round(-pc)}% below`} your 4-week weekly average of ${Math.round(ctx.workload.athleticLoad28dWeeklyAvg)}.${pc > 30 ? ' Sharp increases are worth balancing with rest.' : ''}`, data: { load7: Math.round(ctx.workload.athleticLoad7d), avg: Math.round(ctx.workload.athleticLoad28dWeeklyAvg) } });
  }
  const recent = ctx.recoveryCheckins.filter((r) => r.date >= localDate(addDays(now, -6)) && r.sleepHours != null);
  if (recent.length >= 3) {
    const avg = mean(recent.map((r) => r.sleepHours!))!;
    out.push({ id: 'sleep', kind: 'fact', tone: avg < 7 ? 'warning' : 'positive', area: 'athletics', title: 'Sleep this week', text: `You averaged ${round(avg, 1)} h of sleep across ${recent.length} check-ins in the last 7 days.`, data: { avg: round(avg, 1), count: recent.length } });
  }
  // Skills.
  const masteredRecently = ctx.skillNodes.filter((n) => n.masteredAt && new Date(n.masteredAt) > addDays(now, -30));
  if (masteredRecently.length) out.push({ id: 'skills-mastered', kind: 'fact', tone: 'positive', area: 'skills', title: `${masteredRecently.length} skill${masteredRecently.length === 1 ? '' : 's'} mastered this month`, text: masteredRecently.map((n) => n.title).join(', '), data: { count: masteredRecently.length } });

  // Postponement pattern.
  for (const l of ctx.learned) {
    if (l.kind !== 'postpone' || l.observations < 5 || !l.enabled) continue;
    if (l.value >= 0.4) out.push({ id: `postpone-${l.key}`, kind: 'pattern', tone: 'info', area: 'core', title: `${l.label.replace(' postponement rate', '')} tasks often get postponed`, text: `${l.stats.postponed} of ${l.stats.total} recorded ${l.label.replace(' postponement rate', '')} tasks were postponed at least once. Smaller tasks or a dedicated time block may help, if that matches how you work.`, data: { rate: Math.round(l.value * 100) } });
  }
  return out;
}
