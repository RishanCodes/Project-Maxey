/**
 * ENGINE III — Scheduling Engine
 *
 * Deterministic constraint-based scheduling:
 *  1. fixed commitments  2. protected time  3. free windows  4. eligible tasks
 *  5. realistic durations (Learning Engine)  6. priorities + dependencies (Priority/Goal Engines)
 *  7. greedy assignment to windows  8. splitting when permitted  9. conflict detection and
 *  bounded backtracking for deadline misses  10. unplaceable tasks  11. explainable proposal.
 *
 * Greedy with bounded backtracking; it does not claim global optimality. Fixed commitments
 * and protected time (sleep, meals, recovery, leisure) are never used for tasks.
 */
import type { Task } from '@/db/types';
import { expandEvents, expandProtected, findConflicts, type Conflict, type Occurrence } from '../calendar';
import { freeWindowsOn, type ContextSnapshot } from './context';
import { computePriorities, explainPriority, type PriorityResult } from './priority';
import { hourSuitability, hoursKey } from './learning';
import { addDays, addMinutes, localDate, startOfDay } from '@/lib/time';

export interface SchedulingOptions {
  /** First day to plan (defaults to now). Planning today starts from the current time. */
  from?: Date;
  days: number;
  /** Restrict to these tasks. */
  taskIds?: string[];
  maxBacktracks?: number;
}

export interface PlacedBlock {
  taskId: string;
  title: string;
  start: Date;
  end: Date;
  part: number;
  parts: number;
  afterDeadline: boolean;
  reasons: string[];
}

export interface UnscheduledTask {
  taskId: string;
  title: string;
  reason: string;
}

export interface DaySummary {
  date: string;
  freeMinutes: number;
  plannedMinutes: number;
  commitments: number;
  focusCapReached: boolean;
}

export interface Move {
  taskId: string;
  title: string;
  from: { start: string; end: string } | null;
  to: { start: string; end: string } | null;
}

export interface ScheduleProposal {
  createdAt: string;
  from: string;
  to: string;
  blocks: PlacedBlock[];
  unscheduled: UnscheduledTask[];
  conflicts: Conflict[];
  existingConflicts: string[];
  moves: Move[];
  days: DaySummary[];
  explanation: string[];
  backtracks: number;
}

interface Slot {
  start: Date;
  end: Date;
  day: string;
}

interface Placement {
  taskId: string;
  pieces: { start: Date; end: Date; consumedEnd: Date }[];
  afterDeadline: boolean;
  reasons: string[];
}

const ms = (d: Date) => d.getTime();
const minutesOf = (a: Date, b: Date) => Math.floor((ms(b) - ms(a)) / 60000);

class WindowPool {
  slots: Slot[];
  constructor(slots: Slot[]) {
    this.slots = slots.slice().sort((a, b) => ms(a.start) - ms(b.start));
  }
  take(start: Date, end: Date) {
    const next: Slot[] = [];
    for (const s of this.slots) {
      if (end <= s.start || start >= s.end) {
        next.push(s);
        continue;
      }
      if (start > s.start) next.push({ start: s.start, end: start, day: s.day });
      if (end < s.end) next.push({ start: end, end: s.end, day: s.day });
    }
    this.slots = next.filter((s) => minutesOf(s.start, s.end) >= 1).sort((a, b) => ms(a.start) - ms(b.start));
  }
  give(start: Date, end: Date, day: string) {
    const all = [...this.slots, { start, end, day }].sort((a, b) => ms(a.start) - ms(b.start));
    const merged: Slot[] = [];
    for (const s of all) {
      const last = merged[merged.length - 1];
      if (last && last.day === s.day && ms(s.start) <= ms(last.end)) last.end = new Date(Math.max(ms(last.end), ms(s.end)));
      else merged.push({ ...s });
    }
    this.slots = merged;
  }
}

/** Task-eligibility for scheduling (blocked tasks may be chained after blockers in the same plan). */
function schedulable(t: Task, ctx: ContextSnapshot): string | null {
  if (t.status === 'done' || t.status === 'cancelled') return 'Closed';
  if (ctx.parentTaskIds.has(t.id)) return 'Has open subtasks (they are scheduled instead)';
  return null;
}

export function proposeSchedule(ctx: ContextSnapshot, options: SchedulingOptions): ScheduleProposal {
  const prefs = ctx.prefs;
  const plan = prefs.planning;
  const fromDay = startOfDay(options.from ?? ctx.now);
  const toDay = addDays(fromDay, options.days);
  const maxBacktracks = options.maxBacktracks ?? 25;
  const explanation: string[] = [];

  // 1–3. Commitments, protected time and free windows per day.
  const occ: Occurrence[] = [...expandEvents(ctx.events, fromDay, toDay), ...expandProtected(prefs.protectedTime, fromDay, toDay)];
  const flexBlocks = occ.filter((o) => o.kind === 'block' && o.flexible);
  const days: DaySummary[] = [];
  const slots: Slot[] = [];
  for (let d = new Date(fromDay); d < toDay; d = addDays(d, 1)) {
    const date = localDate(d);
    const isWorking = plan.workingDays.includes(d.getDay());
    const windows = isWorking ? freeWindowsOn(d, ctx, ms(d) <= ms(ctx.now) && ms(ctx.now) < ms(addDays(d, 1)) ? ctx.now : undefined) : [];
    for (const w of windows) slots.push({ start: w.start, end: w.end, day: date });
    days.push({
      date,
      freeMinutes: windows.reduce((a, w) => a + w.minutes, 0),
      plannedMinutes: 0,
      commitments: occ.filter((o) => localDate(o.start) === date && o.source === 'event' && !(o.kind === 'block' && o.flexible)).length,
      focusCapReached: false,
    });
  }
  const pool = new WindowPool(slots);
  const dayMinutes = new Map(days.map((d) => [d.date, 0]));
  explanation.push(
    `Planned ${options.days === 1 ? 'today' : `${options.days} days`} using ${days.reduce((a, d) => a + d.freeMinutes, 0)} free minutes between ${plan.dayStart} and ${plan.dayEnd}, after removing ${occ.filter((o) => o.source === 'event').length} calendar commitments and ${occ.filter((o) => o.source === 'protected').length} protected-time blocks.`,
  );

  // 4–6. Eligible tasks, durations and priorities.
  const priorityRun = computePriorities(ctx);
  const prio = new Map<string, PriorityResult>(priorityRun.ranked.map((r) => [r.task.id, r]));
  const restrict = options.taskIds ? new Set(options.taskIds) : null;
  const candidates: Task[] = [];
  const unscheduled: UnscheduledTask[] = [];
  for (const t of ctx.openTasks) {
    if (restrict && !restrict.has(t.id)) continue;
    const r = schedulable(t, ctx);
    if (r) continue;
    candidates.push(t);
  }
  const candIds = new Set(candidates.map((t) => t.id));
  // Blocked tasks are only schedulable if every open blocker is also being scheduled.
  for (const t of [...candidates]) {
    const openBlockers = t.dependsOn.map((d) => ctx.taskById.get(d)).filter((b): b is Task => !!b && b.status !== 'done' && b.status !== 'cancelled');
    const missing = openBlockers.filter((b) => !candIds.has(b.id));
    if (missing.length) {
      candIds.delete(t.id);
      unscheduled.push({ taskId: t.id, title: t.title, reason: `Waiting on ${missing.map((m) => `“${m.title}”`).join(', ')}, which cannot be scheduled.` });
    }
  }
  const eligible = candidates.filter((t) => candIds.has(t.id));
  const durationOf = (t: Task) => prio.get(t.id)?.estimateMinutes ?? Math.max(5, (t.estimateMinutes ?? plan.defaultTaskMinutes) - t.timeLogs.reduce((a, b) => a + b.minutes, 0));
  const scoreOf = (t: Task) => prio.get(t.id)?.score ?? 0;
  // Blocked tasks have no priority score (they are excluded from recommendations); compute order from priority then deadline.
  // Routine occurrences with a preferred time are anchored first so ranked work cannot take
  // their slot; everything else is ordered by priority, then deadline.
  const anchored = (t: Task) => (t.routineId && t.scheduledStart ? 1 : 0);
  const order = eligible.slice().sort((a, b) => anchored(b) - anchored(a) || scoreOf(b) - scoreOf(a) || (a.deadline ?? '9').localeCompare(b.deadline ?? '9'));

  const placements = new Map<string, Placement>();
  let backtracks = 0;
  const failed = new Map<string, string>();

  const earliestFor = (t: Task): Date => {
    let e = ctx.now;
    if (t.availableFrom && new Date(t.availableFrom) > e) e = new Date(t.availableFrom);
    for (const d of t.dependsOn) {
      const p = placements.get(d);
      if (p) for (const piece of p.pieces) if (piece.end > e) e = piece.end;
    }
    return e;
  };

  const slotScore = (t: Task, start: Date, earliest: Date): number => {
    let s = -minutesOf(earliest, start) / 30; // earlier is better
    const hs = hourSuitability(ctx.learnedByKey.get(hoursKey(t.category)), start.getHours(), prefs.learning.minObservations);
    if (hs != null && prefs.learning.enabled) s += hs / 25;
    if (plan.preferMornings && t.energy === 'high' && start.getHours() < 12) s += 3;
    if (flexBlocks.some((b) => b.category === t.category && start >= b.start && start < b.end)) s += 6;
    return s;
  };

  const capOk = (day: string, minutes: number) => (dayMinutes.get(day) ?? 0) + minutes <= plan.maxFocusMinutesPerDay;

  const tryPlace = (t: Task, honourDeadline: boolean): Placement | null => {
    const minutes = durationOf(t);
    const earliest = earliestFor(t);
    const deadline = t.deadline ? new Date(t.deadline) : null;
    const limit = honourDeadline && deadline ? deadline : toDay;
    // Routine with a preferred time: try that exact slot first.
    if (t.routineId && t.scheduledStart) {
      const s = new Date(t.scheduledStart);
      const e = addMinutes(s, minutes);
      const slot = pool.slots.find((x) => x.start <= s && x.end >= e);
      if (slot && s >= earliest && capOk(slot.day, minutes)) return { taskId: t.id, pieces: [{ start: s, end: e, consumedEnd: e }], afterDeadline: false, reasons: ['Kept at the routine’s preferred time.'] };
    }
    // Whole placement: score candidate starts within the first feasible day.
    const cands: { start: Date; slot: Slot }[] = [];
    for (const slot of pool.slots) {
      const start = slot.start < earliest ? earliest : slot.start;
      const end = addMinutes(start, minutes);
      if (end > slot.end || end > limit) continue;
      if (!capOk(slot.day, minutes)) continue;
      cands.push({ start, slot });
      // also consider later starts within a large window on the same day (hourly), for preference scoring
      for (let s2 = addMinutes(start, 60); addMinutes(s2, minutes) <= slot.end && addMinutes(s2, minutes) <= limit; s2 = addMinutes(s2, 60)) cands.push({ start: s2, slot });
    }
    if (cands.length) {
      const firstDay = cands[0].slot.day;
      const sameDay = cands.filter((c) => c.slot.day === firstDay);
      const best = sameDay.reduce((a, b) => (slotScore(t, b.start, earliest) > slotScore(t, a.start, earliest) ? b : a));
      const end = addMinutes(best.start, minutes);
      const consumedEnd = new Date(Math.min(ms(addMinutes(end, plan.bufferMinutes)), ms(best.slot.end)));
      const reasons = [best.start > earliest && best === sameDay[0] ? 'First free window that fits.' : best === sameDay[0] ? 'Earliest available time.' : 'Chosen within the day to match your usual hours, energy or a matching time block.'];
      return { taskId: t.id, pieces: [{ start: best.start, end, consumedEnd }], afterDeadline: !!deadline && end > deadline, reasons };
    }
    // Split placement.
    if (plan.allowSplitting && t.splittable && minutes >= plan.minBlockMinutes * 2) {
      const pieces: Placement['pieces'] = [];
      let remaining = minutes;
      const used = new Map<string, number>();
      for (const slot of pool.slots) {
        if (remaining <= 0) break;
        const start = slot.start < earliest ? earliest : slot.start;
        const avail = Math.min(minutesOf(start, slot.end), minutesOf(start, limit));
        const capLeft = plan.maxFocusMinutesPerDay - (dayMinutes.get(slot.day) ?? 0) - (used.get(slot.day) ?? 0);
        let take = Math.min(avail, remaining, capLeft);
        if (take < plan.minBlockMinutes) continue;
        if (remaining - take > 0 && remaining - take < plan.minBlockMinutes) take = remaining - plan.minBlockMinutes;
        if (take < plan.minBlockMinutes) continue;
        const end = addMinutes(start, take);
        pieces.push({ start, end, consumedEnd: new Date(Math.min(ms(addMinutes(end, plan.bufferMinutes)), ms(slot.end))) });
        used.set(slot.day, (used.get(slot.day) ?? 0) + take);
        remaining -= take;
      }
      if (remaining <= 0 && pieces.length) {
        const last = pieces[pieces.length - 1];
        return { taskId: t.id, pieces, afterDeadline: !!deadline && last.end > deadline, reasons: [`Split into ${pieces.length} sessions of at least ${plan.minBlockMinutes} min because no single free window fits ${minutes} min.`] };
      }
    }
    return null;
  };

  const commit = (p: Placement) => {
    placements.set(p.taskId, p);
    for (const piece of p.pieces) {
      pool.take(piece.start, piece.consumedEnd);
      const day = localDate(piece.start);
      dayMinutes.set(day, (dayMinutes.get(day) ?? 0) + minutesOf(piece.start, piece.end));
    }
  };

  const uncommit = (taskId: string) => {
    const p = placements.get(taskId);
    if (!p) return;
    placements.delete(taskId);
    for (const piece of p.pieces) {
      const day = localDate(piece.start);
      pool.give(piece.start, piece.consumedEnd, day);
      dayMinutes.set(day, (dayMinutes.get(day) ?? 0) - minutesOf(piece.start, piece.end));
    }
  };

  const placing = new Set<string>();
  const place = (t: Task): boolean => {
    if (placements.has(t.id)) return true;
    if (failed.has(t.id)) return false;
    if (placing.has(t.id)) return false;
    placing.add(t.id);
    // Dependencies first.
    for (const d of t.dependsOn) {
      const dep = ctx.taskById.get(d);
      if (dep && candIds.has(dep.id) && !placements.has(dep.id)) {
        if (!place(dep)) {
          failed.set(t.id, `Its prerequisite “${dep.title}” could not be scheduled in this period.`);
          placing.delete(t.id);
          return false;
        }
      }
    }
    let p = tryPlace(t, true);
    let committed = false;
    // Bounded backtracking: free time before the deadline by moving lower-priority, less-urgent work.
    if (!p && t.deadline && backtracks < maxBacktracks) {
      const deadline = new Date(t.deadline);
      const victims = [...placements.values()]
        .map((pl) => ctx.taskById.get(pl.taskId)!)
        .filter((v) => v && scoreOf(v) < scoreOf(t) && (!v.deadline || new Date(v.deadline) > deadline) && !t.dependsOn.includes(v.id))
        .filter((v) => placements.get(v.id)!.pieces.some((pc) => pc.start < deadline))
        .sort((a, b) => scoreOf(a) - scoreOf(b));
      for (const v of victims) {
        if (backtracks >= maxBacktracks) break;
        // Never move a task whose dependents are already placed after it.
        if ([...placements.keys()].some((id) => ctx.taskById.get(id)?.dependsOn.includes(v.id))) continue;
        backtracks++;
        const saved = placements.get(v.id)!;
        uncommit(v.id);
        const attempt = tryPlace(t, true);
        if (attempt) {
          commit(attempt);
          const re = tryPlace(v, true);
          if (re) {
            re.reasons.push(`Moved to make room for “${t.title}”, which is due sooner.`);
            commit(re);
            attempt.reasons.push(`Made room by moving “${v.title}” (lower priority, later or no deadline).`);
            p = attempt;
            committed = true;
            break;
          }
          uncommit(t.id);
        }
        commit(saved);
      }
    }
    if (!p) p = tryPlace(t, false); // after the deadline, flagged
    placing.delete(t.id);
    if (!p) {
      const minutes = durationOf(t);
      failed.set(t.id, `No free window of ${minutes} min${t.splittable && plan.allowSplitting ? ` (or ${plan.minBlockMinutes}-min pieces)` : ''} remains in this period${t.deadline ? ' before or after its deadline' : ''}.`);
      return false;
    }
    if (!committed) commit(p);
    return true;
  };

  for (const t of order) place(t);

  // 10–11. Build the proposal.
  const blocks: PlacedBlock[] = [];
  for (const t of order) {
    const p = placements.get(t.id);
    if (!p) {
      unscheduled.push({ taskId: t.id, title: t.title, reason: failed.get(t.id) ?? 'Could not be placed.' });
      continue;
    }
    const pr = prio.get(t.id);
    const why = pr ? explainPriority(pr, 2) : t.dependsOn.length ? 'Scheduled after its prerequisites.' : '';
    p.pieces.forEach((piece, i) =>
      blocks.push({
        taskId: t.id,
        title: t.title,
        start: piece.start,
        end: piece.end,
        part: i + 1,
        parts: p.pieces.length,
        afterDeadline: p.afterDeadline,
        reasons: [...(why ? [why] : []), ...p.reasons, ...(pr && pr.estimateExplanation ? [pr.estimateExplanation] : []), ...(p.afterDeadline ? [`⚠ Ends after its deadline (${new Date(t.deadline!).toLocaleString()}): not enough free time before it.`] : [])],
      }),
    );
  }
  blocks.sort((a, b) => ms(a.start) - ms(b.start));
  for (const d of days) {
    d.plannedMinutes = dayMinutes.get(d.date) ?? 0;
    d.focusCapReached = d.plannedMinutes >= plan.maxFocusMinutesPerDay;
  }

  // 9. Conflicts in the calendar and in the current schedule.
  // Protected time (meals, sleep) that falls inside a commitment is not a conflict: the
  // commitment wins and that time is simply unavailable. Only commitment overlaps are reported.
  const conflicts = findConflicts(occ.filter((o) => o.source === 'event' && !(o.kind === 'block' && o.flexible)));
  const existingConflicts: string[] = [];
  const busy = occ.filter((o) => !(o.kind === 'block' && o.flexible) && !o.allDay);
  for (const t of ctx.openTasks) {
    if (!t.scheduledStart || !t.scheduledEnd) continue;
    const s = new Date(t.scheduledStart);
    const e = new Date(t.scheduledEnd);
    if (e <= fromDay || s >= toDay) continue;
    const hit = busy.find((o) => o.start < e && o.end > s);
    if (hit) existingConflicts.push(`“${t.title}” is currently scheduled during “${hit.title}” (${s.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}).`);
    else if (t.deadline && e > new Date(t.deadline)) existingConflicts.push(`“${t.title}” is currently scheduled to finish after its deadline.`);
  }

  // Moves relative to the current schedule.
  const moves: Move[] = [];
  const proposedById = new Map<string, { start: Date; end: Date }>();
  for (const b of blocks) {
    const cur = proposedById.get(b.taskId);
    proposedById.set(b.taskId, { start: cur ? cur.start : b.start, end: b.end });
  }
  for (const t of eligible) {
    const prop = proposedById.get(t.id);
    const curStart = t.scheduledStart;
    const curEnd = t.scheduledEnd;
    const changed = prop ? !curStart || new Date(curStart).getTime() !== prop.start.getTime() || new Date(curEnd ?? curStart).getTime() !== prop.end.getTime() : !!curStart;
    if (changed)
      moves.push({
        taskId: t.id,
        title: t.title,
        from: curStart ? { start: curStart, end: curEnd ?? curStart } : null,
        to: prop ? { start: prop.start.toISOString(), end: prop.end.toISOString() } : null,
      });
  }

  const late = blocks.filter((b) => b.afterDeadline && b.part === b.parts);
  explanation.push(`Ordered ${eligible.length} schedulable tasks by priority score, placing prerequisites first and using learned durations where enough history exists.`);
  if (backtracks) explanation.push(`Backtracking: ${backtracks} rearrangement attempt(s) to fit deadline-bound work.`);
  if (late.length) explanation.push(`${late.length} task(s) can only be placed after their deadline.`);
  if (unscheduled.length) explanation.push(`${unscheduled.length} task(s) could not be placed.`);
  if (conflicts.length) explanation.push(`${conflicts.length} overlap(s) between calendar commitments need your attention.`);
  explanation.push('This is a greedy proposal, not a guaranteed optimum. Nothing changes until you apply it.');

  return {
    createdAt: ctx.now.toISOString(),
    from: fromDay.toISOString(),
    to: toDay.toISOString(),
    blocks,
    unscheduled,
    conflicts,
    existingConflicts,
    moves,
    days,
    explanation,
    backtracks,
  };
}
