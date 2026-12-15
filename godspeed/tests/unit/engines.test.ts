import { describe, expect, it } from 'vitest';
import { defaultPreferences } from '@/db/defaults';
import type { CalendarEvent, LearnedPreference, Milestone, SkillDependency, SkillNode, Task } from '@/db/types';
import { assembleContext, subtractIntervals, type ContextData } from '@/core/engines/context';
import { computePriorities, deadlineUrgency, normaliseWeights } from '@/core/engines/priority';
import { proposeSchedule } from '@/core/engines/scheduling';
import { decideNextActions } from '@/core/engines/decision';
import { canMaster, detectCycles, findBottlenecks, findCycle, milestoneProgress, recomputeSkillStates, weightedMean } from '@/core/engines/goal';
import { estimateDuration, ewma, observeDuration } from '@/core/engines/learning';
import { evaluateCondition, gate, lastReviewSlot, MAX_CHAIN_DEPTH } from '@/core/engines/automation';
import { estimationAccuracy, generateInsights, linearSlope, rollingAverage, trendOf, weightedGrade } from '@/core/engines/insight';
import { expandEvents, expandProtected, findConflicts, recursOn } from '@/core/calendar';
import { newTask, parseQuickCapture } from '@/db/repo/tasks';

const NOW = new Date(2026, 11, 14, 9, 0, 0); // Mon 14 Dec 2026, 09:00 local

function data(partial: Partial<ContextData> = {}): ContextData {
  const prefs = defaultPreferences(NOW);
  prefs.protectedTime = prefs.protectedTime.filter((p) => p.kind === 'sleep');
  return {
    prefs,
    tasks: [],
    events: [],
    goals: [],
    objectives: [],
    milestones: [],
    skillTrees: [],
    skillNodes: [],
    skillDependencies: [],
    projects: [],
    projectItems: [],
    subjects: [],
    academicRecords: [],
    athleticSessions: [],
    gameRecords: [],
    recoveryCheckins: [],
    learned: [],
    recommendations: [],
    feedback: [],
    ...partial,
  };
}

function task(p: Partial<Task> & { title: string }): Task {
  const t = newTask({ ...p }, new Date(NOW.getTime() - 2 * 86400000));
  return { ...t, ...p };
}

function event(title: string, start: Date, end: Date, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: `ev-${title}`,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    title,
    kind: 'fixed',
    start: start.toISOString(),
    end: end.toISOString(),
    allDay: false,
    category: 'School',
    location: '',
    notes: '',
    recurrence: null,
    exceptions: [],
    protectedKind: null,
    flexible: false,
    links: {},
    ...extra,
  };
}

const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 11, 14 + dayOffset, h, m, 0);

describe('Priority Engine', () => {
  it('normalises weights to sum to 1 and defaults to spec percentages', () => {
    const w = normaliseWeights(defaultPreferences().priorityWeights);
    expect(w.deadline).toBeCloseTo(0.25);
    expect(w.importance).toBeCloseTo(0.25);
    expect(w.goal).toBeCloseTo(0.2);
    expect(w.dependency).toBeCloseTo(0.15);
    expect(w.context).toBeCloseTo(0.1);
    expect(w.age).toBeCloseTo(0.05);
    expect(Object.values(w).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });

  it('raises urgency when a deadline moves closer', () => {
    const t = task({ title: 'Essay', deadline: at(9, 0, 10).toISOString() });
    const far = deadlineUrgency(t, NOW, 60).value;
    const near = deadlineUrgency({ ...t, deadline: at(17, 0, 0).toISOString() }, NOW, 60).value;
    expect(near).toBeGreaterThan(far);
    expect(deadlineUrgency({ ...t, deadline: at(8, 0, 0).toISOString() }, NOW, 60).value).toBe(100);
  });

  it('excludes completed, blocked and unavailable tasks and stores factor contributions', () => {
    const a = task({ title: 'A', importance: 5 });
    const b = task({ title: 'B', dependsOn: [a.id] });
    const c = task({ title: 'C', status: 'done', completedAt: NOW.toISOString() });
    const d = task({ title: 'D', availableFrom: at(9, 0, 3).toISOString() });
    const ctx = assembleContext(data({ tasks: [a, b, c, d] }), NOW);
    const run = computePriorities(ctx);
    expect(run.ranked.map((r) => r.task.title)).toEqual(['A']);
    expect(run.excluded.find((e) => e.task.title === 'B')?.reason).toMatch(/Blocked by “A”/);
    expect(run.excluded.find((e) => e.task.title === 'D')?.reason).toMatch(/Not available/);
    const top = run.ranked[0];
    expect(top.contributions).toHaveLength(6);
    const sum = top.contributions.reduce((s, c) => s + c.raw * c.weight, 0);
    expect(top.score).toBeCloseTo(sum, 0);
    // A unblocks B: dependency factor > 0
    expect(top.contributions.find((c) => c.factor === 'dependency')!.raw).toBeGreaterThan(0);
  });

  it('handles missing data with neutral context and zero deadline urgency', () => {
    const t = task({ title: 'Loose end', deadline: null });
    const ctx = assembleContext(data({ tasks: [t] }), new Date(2026, 11, 14, 23, 30));
    const r = computePriorities(ctx).ranked[0];
    expect(r.contributions.find((c) => c.factor === 'deadline')!.raw).toBe(0);
    expect(r.contributions.find((c) => c.factor === 'context')!.note).toMatch(/Neutral/);
  });

  it('ranks a goal-linked task above an identical unlinked one', () => {
    const goal = { id: 'g1', createdAt: '', updatedAt: '', title: 'Make varsity', description: '', category: 'Athletics', status: 'active' as const, targetDate: null, importance: 5 as const, reviewNotes: [], linkedProjectIds: [], linkedSkillTreeIds: [], completedAt: null };
    const linked = task({ title: 'Linked', links: { goalId: 'g1' } });
    const plain = task({ title: 'Plain' });
    const ctx = assembleContext(data({ tasks: [plain, linked], goals: [goal] }), NOW);
    expect(computePriorities(ctx).ranked[0].task.title).toBe('Linked');
  });
});

describe('Scheduling Engine', () => {
  it('respects fixed commitments and protected time', () => {
    const t1 = task({ title: 'Deep work', estimateMinutes: 120, splittable: false });
    const ev = event('Class', at(10), at(12));
    const d = data({ tasks: [t1], events: [ev] });
    d.prefs.protectedTime.push({ id: 'lunch', label: 'Lunch', kind: 'meal', weekdays: [0, 1, 2, 3, 4, 5, 6], start: '12:00', end: '13:00', enabled: true });
    const ctx = assembleContext(d, NOW);
    const p = proposeSchedule(ctx, { days: 1 });
    expect(p.blocks).toHaveLength(1);
    const b = p.blocks[0];
    // 09:00–10:00 is too short for 120 min; class 10–12, lunch 12–13 → first fit 13:00
    expect(b.start.getHours()).toBe(13);
    for (const blk of p.blocks) {
      expect(blk.end <= new Date(ev.start) ? true : blk.start >= new Date(ev.end)).toBe(true);
      expect(blk.start >= at(13) || blk.end <= at(12)).toBe(true);
    }
  });

  it('keeps routine occurrences at their preferred time ahead of ranked work', () => {
    const routine = task({ title: 'Stretch', estimateMinutes: 15, importance: 1, routineId: 'r1', occurrenceDate: '2026-12-14', scheduledStart: at(21, 30).toISOString(), scheduledEnd: at(21, 45).toISOString() });
    const busy = task({ title: 'Big', estimateMinutes: 60, importance: 5, splittable: false });
    // Only 21:00–22:00 is free, so ranked work would take the routine's slot without anchoring.
    const ctx = assembleContext(data({ tasks: [busy, routine], events: [event('Busy', at(9), at(21))] }), NOW);
    const p = proposeSchedule(ctx, { days: 1 });
    const r = p.blocks.find((b) => b.taskId === routine.id)!;
    expect(r.start.getHours()).toBe(21);
    expect(r.start.getMinutes()).toBe(30);
  });

  it('does not report protected time inside a commitment as a conflict', () => {
    const d = data({ events: [event('School', at(8), at(15))] });
    d.prefs.protectedTime.push({ id: 'lunch', label: 'Lunch', kind: 'meal', weekdays: [0, 1, 2, 3, 4, 5, 6], start: '12:30', end: '13:00', enabled: true });
    const p = proposeSchedule(assembleContext(d, NOW), { days: 1 });
    expect(p.conflicts).toHaveLength(0);
    const clash = proposeSchedule(assembleContext(data({ events: [event('A', at(10), at(11)), event('B', at(10, 30), at(11, 30))] }), NOW), { days: 1 });
    expect(clash.conflicts).toHaveLength(1);
  });

  it('never schedules into sleep and reports tasks that cannot fit', () => {
    const big = task({ title: 'Huge', estimateMinutes: 2000, splittable: false });
    const ctx = assembleContext(data({ tasks: [big] }), NOW);
    const p = proposeSchedule(ctx, { days: 1 });
    expect(p.blocks).toHaveLength(0);
    expect(p.unscheduled[0].title).toBe('Huge');
  });

  it('splits splittable tasks across windows when allowed', () => {
    const t = task({ title: 'Long study', estimateMinutes: 150, splittable: true });
    const ctx = assembleContext(data({ tasks: [t], events: [event('Practice', at(10, 30), at(12)), event('Club', at(13, 30), at(22))] }), NOW);
    const p = proposeSchedule(ctx, { days: 1 });
    const parts = p.blocks.filter((b) => b.taskId === t.id);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.reduce((a, b) => a + (b.end.getTime() - b.start.getTime()) / 60000, 0)).toBeGreaterThanOrEqual(150);
  });

  it('places prerequisites before dependents', () => {
    const a = task({ title: 'Outline', estimateMinutes: 30, importance: 1 });
    const b = task({ title: 'Draft', estimateMinutes: 30, importance: 5, dependsOn: [a.id] });
    const ctx = assembleContext(data({ tasks: [a, b] }), NOW);
    const p = proposeSchedule(ctx, { days: 1 });
    const pa = p.blocks.find((x) => x.taskId === a.id)!;
    const pb = p.blocks.find((x) => x.taskId === b.id)!;
    expect(pa.end <= pb.start).toBe(true);
  });

  it('detects overlapping fixed commitments as hard conflicts', () => {
    const ctx = assembleContext(data({ events: [event('Exam', at(14), at(16)), event('Dentist', at(15), at(16))] }), NOW);
    const p = proposeSchedule(ctx, { days: 1 });
    expect(p.conflicts.some((c) => c.severity === 'hard')).toBe(true);
  });

  it('backtracks to fit a deadline-bound task ahead of lower-priority work', () => {
    // Only 09:00–11:00 free today before deadline at 11:00.
    const filler = task({ title: 'Filler', estimateMinutes: 120, importance: 3, splittable: false });
    const urgent = task({ title: 'Urgent', estimateMinutes: 90, importance: 2, splittable: false, deadline: at(11).toISOString() });
    const d = data({ tasks: [filler, urgent], events: [event('Block', at(11), at(21))] });
    const ctx = assembleContext(d, NOW);
    const p = proposeSchedule(ctx, { days: 2 });
    const u = p.blocks.find((b) => b.taskId === urgent.id)!;
    expect(u).toBeDefined();
    expect(u.end <= at(11)).toBe(true);
    expect(u.afterDeadline).toBe(false);
  });
});

describe('Decision Engine', () => {
  it('returns up to three options with reasoning and always considers rest', () => {
    const ts = ['A', 'B', 'C', 'D'].map((x, i) => task({ title: x, importance: (5 - i) as Task['importance'], estimateMinutes: 20 }));
    const ctx = assembleContext(data({ tasks: ts }), NOW);
    const r = decideNextActions(ctx);
    expect(r.recommendations.length).toBe(3);
    expect(r.recommendations[0].reasoning.length).toBeGreaterThan(0);
    expect([...r.recommendations, ...r.alternatives].some((o) => o.kind === 'rest')).toBe(true);
  });

  it('excludes blocked tasks and recommends rest during protected time', () => {
    const a = task({ title: 'Blocker' });
    const b = task({ title: 'Blocked', dependsOn: [a.id], importance: 5 });
    const d = data({ tasks: [a, b] });
    d.prefs.protectedTime.push({ id: 'pt', label: 'Family time', kind: 'family', weekdays: [1], start: '08:30', end: '10:00', enabled: true });
    const ctx = assembleContext(d, NOW);
    const r = decideNextActions(ctx);
    expect(r.recommendations.some((o) => o.title === 'Blocked')).toBe(false);
    expect(r.recommendations[0].kind).toBe('rest');
  });

  it('applies the hard time constraint for non-splittable tasks', () => {
    const t = task({ title: 'Long', estimateMinutes: 180, splittable: false });
    const s = task({ title: 'Short', estimateMinutes: 20 });
    const ctx = assembleContext(data({ tasks: [t, s], events: [event('Class', at(10), at(12))] }), NOW);
    const r = decideNextActions(ctx);
    expect(r.rejected.find((x) => x.title === 'Long')?.reason).toMatch(/one sitting/);
  });
});

describe('Goal Engine', () => {
  it('rejects circular dependencies', () => {
    expect(findCycle([{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }], { from: 'c', to: 'a' })).not.toBeNull();
    expect(findCycle([{ from: 'a', to: 'b' }], { from: 'a', to: 'c' })).toBeNull();
    expect(detectCycles(['a', 'b'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]).length).toBe(1);
  });

  it('unlocks skills whose prerequisites are mastered', () => {
    const mk = (id: string, state: SkillNode['state']): SkillNode => ({ id, treeId: 't', title: id, description: '', position: { x: 0, y: 0 }, state, rank: null, requirements: [], resources: [], practiceMinutes: 0, masteredAt: null, history: [], createdAt: '', updatedAt: '' });
    const deps: SkillDependency[] = [{ id: 'd1', treeId: 't', fromId: 'a', toId: 'b', createdAt: '' }, { id: 'd2', treeId: 't', fromId: 'b', toId: 'c', createdAt: '' }];
    const changes = recomputeSkillStates([mk('a', 'mastered'), mk('b', 'locked'), mk('c', 'available')], deps);
    expect(changes).toContainEqual(expect.objectContaining({ nodeId: 'b', to: 'available' }));
    expect(changes).toContainEqual(expect.objectContaining({ nodeId: 'c', to: 'locked' }));
  });

  it('does not equate practice or tasks with mastery', () => {
    const node: SkillNode = { id: 'n', treeId: 't', title: 'Floater', description: '', position: { x: 0, y: 0 }, state: 'practicing', rank: null, practiceMinutes: 500, masteredAt: null, history: [], createdAt: '', updatedAt: '', resources: [], requirements: [{ id: 'r', text: 'Assessment', type: 'assessment', target: 80, met: false, evidence: '' }] };
    const map = new Map([[node.id, node]]);
    expect(canMaster(node, [], map, []).ok).toBe(false);
    expect(canMaster(node, [{ nodeId: 'n', score: 85, passed: true }], map, []).ok).toBe(true);
    expect(canMaster({ ...node, requirements: [] }, [], map, []).ok).toBe(false);
  });

  it('computes weighted milestone progress from real data', () => {
    const t1 = task({ title: 'x', links: { milestoneId: 'm' }, status: 'done' });
    const t2 = task({ title: 'y', links: { milestoneId: 'm' } });
    const m: Milestone = { id: 'm', objectiveId: 'o', title: 'M', description: '', weight: 1, criteria: { type: 'tasks' }, dueDate: null, dependsOn: [], completedAt: null, manualDone: false, order: 0, createdAt: '', updatedAt: '' };
    expect(milestoneProgress(m, { tasks: [t1, t2], skillNodes: [], academicRecords: [] }).value).toBe(50);
    expect(weightedMean([{ value: 100, weight: 3 }, { value: 0, weight: 1 }])).toBe(75);
    const metric: Milestone = { ...m, criteria: { type: 'metric', unit: 'pts', startValue: 10, targetValue: 20, currentValue: 15 } };
    expect(milestoneProgress(metric, { tasks: [], skillNodes: [], academicRecords: [] }).value).toBe(50);
  });

  it('finds bottlenecks', () => {
    const a = task({ title: 'Root' });
    const b = task({ title: 'B', dependsOn: [a.id] });
    const c = task({ title: 'C', dependsOn: [b.id] });
    expect(findBottlenecks([a, b, c])[0]).toMatchObject({ blockedCount: 2 });
  });
});

describe('Adaptive Learning Engine', () => {
  it('uses the EWMA formula with alpha', () => {
    expect(ewma(30, 50, 0.2)).toBeCloseTo(34);
    expect(ewma(null, 50, 0.2)).toBe(50);
  });

  it('requires enough observations and bounds the adjustment', () => {
    const prefs = defaultPreferences();
    let p: LearnedPreference | undefined;
    p = observeDuration(p, 'duration:category:Math', 'Math', 30, 60, 0.2, '');
    p = observeDuration(p, 'duration:category:Math', 'Math', 30, 60, 0.2, '');
    const t = { estimateMinutes: 30, category: 'Math', kind: 'task' as const, actualMinutes: null, timeLogs: [] };
    expect(estimateDuration(t, prefs, new Map([[p.key, p]])).source).toBe('user'); // only 2 obs
    p = observeDuration(p, 'duration:category:Math', 'Math', 30, 600, 0.2, '');
    const est = estimateDuration(t, prefs, new Map([[p.key, p]]));
    expect(est.source).toBe('learned');
    expect(est.minutes).toBeLessThanOrEqual(30 * prefs.learning.maxAdjustRatio);
  });

  it('historical durations improve estimates toward reality', () => {
    let p: LearnedPreference | undefined;
    for (let i = 0; i < 6; i++) p = observeDuration(p, 'k', 'Math', 30, 42, 0.2, '');
    const prefs = defaultPreferences();
    const est = estimateDuration({ estimateMinutes: 30, category: 'Math', kind: 'task', actualMinutes: null, timeLogs: [] }, prefs, new Map([['duration:category:Math', { ...p!, key: 'duration:category:Math' }]]));
    expect(Math.abs(est.minutes - 42)).toBeLessThan(Math.abs(30 - 42));
  });

  it('explicit preferences override inferred values', () => {
    let p = observeDuration(undefined, 'k', 'Math', 30, 60, 0.2, '');
    p = { ...p, source: 'explicit', value: 1.1 };
    p = observeDuration(p, 'k', 'Math', 30, 90, 0.2, '');
    expect(p.value).toBe(1.1);
  });
});

describe('Automation Engine', () => {
  it('evaluates AND / OR / NOT', () => {
    const c = { kind: 'and' as const, children: [{ kind: 'compare' as const, field: 'isComplete', op: 'eq' as const, value: false }, { kind: 'or' as const, children: [{ kind: 'compare' as const, field: 'hoursLeft', op: 'lt' as const, value: 24 }, { kind: 'not' as const, child: { kind: 'compare' as const, field: 'category', op: 'eq' as const, value: 'Art' } }] }] };
    expect(evaluateCondition(c, { isComplete: false, hoursLeft: 50, category: 'Math' })).toBe(true);
    expect(evaluateCondition(c, { isComplete: false, hoursLeft: 50, category: 'Art' })).toBe(false);
    expect(evaluateCondition(c, { isComplete: true, hoursLeft: 5, category: 'Math' })).toBe(false);
  });

  it('prevents loops, duplicates and honours cooldowns', () => {
    const rule = { id: 'r', name: 'r', enabled: true, cooldownMinutes: 10, lastRunAt: new Date(NOW.getTime() - 5 * 60000).toISOString() } as never;
    expect(gate({ rule, dedupeKey: 'k', depth: MAX_CHAIN_DEPTH + 1, now: NOW, existingKeys: new Set(), recentExecutionCount: 0 }).ok).toBe(false);
    expect(gate({ rule: { ...(rule as object), lastRunAt: null } as never, dedupeKey: 'k', depth: 0, now: NOW, existingKeys: new Set(['k']), recentExecutionCount: 0 }).ok).toBe(false);
    const cd = gate({ rule, dedupeKey: 'k2', depth: 0, now: NOW, existingKeys: new Set(), recentExecutionCount: 0 });
    expect(cd.ok).toBe(false);
    expect(gate({ rule: { ...(rule as object), lastRunAt: null } as never, dedupeKey: 'k2', depth: 0, now: NOW, existingKeys: new Set(), recentExecutionCount: 999 }).ok).toBe(false);
  });

  it('finds the most recent review slot', () => {
    const slot = lastReviewSlot(NOW, 0, '18:00'); // Sunday before Monday 14 Dec
    expect(slot.getDay()).toBe(0);
    expect(slot.getDate()).toBe(13);
  });
});

describe('Insight Engine', () => {
  it('computes rolling averages, slopes and trends', () => {
    expect(rollingAverage([2, 4, 6], 2)).toEqual([2, 3, 5]);
    expect(linearSlope([1, 2, 3, 4])).toBeCloseTo(1);
    expect(trendOf([1, 2, 3, 4])).toBe('up');
    expect(trendOf([5, 5, 5])).toBe('flat');
  });

  it('reports duration accuracy only with enough data, using real values', () => {
    const done = (est: number, act: number, i: number) => task({ title: `m${i}`, category: 'Math', status: 'done', estimateMinutes: est, actualMinutes: act, completedAt: new Date(NOW.getTime() - i * 3600000).toISOString() });
    const two = [done(30, 40, 1), done(30, 44, 2)];
    expect(generateInsights(assembleContext(data({ tasks: two }), NOW)).some((i) => i.id === 'est-Math')).toBe(false);
    const six = [30, 40, 44, 42, 45, 41].map((a, i) => done(30, a + 0, i + 1)).slice(0, 6);
    const ins = generateInsights(assembleContext(data({ tasks: six }), NOW)).find((i) => i.id === 'est-Math')!;
    expect(ins.text).toMatch(/average of \d+ minutes, compared with your original estimate of 30 minutes/);
    expect(estimationAccuracy(six)[0].count).toBe(6);
  });

  it('computes weighted grades from configured weights', () => {
    const g = weightedGrade([{ gradeCategory: 'Exams', score: 80, maxScore: 100 }, { gradeCategory: 'Homework', score: 10, maxScore: 10 }], [{ category: 'Exams', weight: 60 }, { category: 'Homework', weight: 40 }]);
    expect(g).toBeCloseTo(88);
  });
});

describe('Calendar and capture helpers', () => {
  it('expands weekly recurrences and overnight protected time', () => {
    const ev = event('Practice', at(16), at(18), { recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3], until: null } });
    const occ = expandEvents([ev], at(0), at(0, 0, 7));
    expect(occ.map((o) => o.start.getDay())).toEqual([1, 3]);
    const prot = expandProtected([{ id: 's', label: 'Sleep', kind: 'sleep', weekdays: [0, 1, 2, 3, 4, 5, 6], start: '22:30', end: '07:00', enabled: true }], at(0), at(23, 59));
    expect(prot.some((p) => p.end.getHours() === 7)).toBe(true);
    expect(recursOn({ freq: 'daily', interval: 2, weekdays: [], until: null }, at(0), at(0, 0, 2))).toBe(true);
  });

  it('finds overlaps and subtracts busy intervals', () => {
    const a = expandEvents([event('A', at(9), at(10)), event('B', at(9, 30), at(11))], at(0), at(23));
    expect(findConflicts(a)[0].overlapMinutes).toBe(30);
    const free = subtractIntervals(at(8), at(12), [{ start: at(9), end: at(10) }]);
    expect(free.map((w) => w.minutes)).toEqual([60, 120]);
  });

  it('parses quick capture syntax', () => {
    const p = parseQuickCapture('Email coach !4 ~15m #athletics @tomorrow', NOW);
    expect(p.title).toBe('Email coach');
    expect(p.importance).toBe(4);
    expect(p.estimateMinutes).toBe(15);
    expect(p.tags).toEqual(['athletics']);
    expect(new Date(p.deadline!).getDate()).toBe(15);
  });
});
