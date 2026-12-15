import { db } from '../db';
import type { Goal, Milestone, Objective, ProgressSnapshot, ReviewNote } from '../types';
import { emit } from '@/core/events';
import { findCycle, goalProgress, milestoneProgress, objectiveProgress, type ProgressInputs } from '@/core/engines/goal';
import { uid } from '@/lib/id';
import { localDate } from '@/lib/time';
import { logActivity, requireText, stamp, ValidationError, type WriteOptions } from './base';

export async function progressInputs(): Promise<ProgressInputs> {
  const [tasks, skillNodes, academicRecords] = await Promise.all([db.tasks.toArray(), db.skillNodes.toArray(), db.academicRecords.toArray()]);
  return { tasks, skillNodes, academicRecords };
}

/* ------------------------------ Goals ------------------------------ */

export async function createGoal(input: Partial<Goal> & { title: string }, opts: WriteOptions = {}): Promise<Goal> {
  const g = stamp<Omit<Goal, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      title: requireText(input.title, 'Title'),
      description: input.description ?? '',
      category: input.category ?? 'Personal',
      status: input.status ?? 'active',
      targetDate: input.targetDate ?? null,
      importance: input.importance ?? 3,
      reviewNotes: input.reviewNotes ?? [],
      linkedProjectIds: input.linkedProjectIds ?? [],
      linkedSkillTreeIds: input.linkedSkillTreeIds ?? [],
      completedAt: null,
    },
    opts.now,
  ) as Goal;
  await db.goals.add(g);
  if (!opts.silent) await logActivity('objectives', 'goal.created', `Created goal “${g.title}”`, { type: 'goal', id: g.id }, opts.now);
  return g;
}

export async function updateGoal(id: string, patch: Partial<Goal>, opts: WriteOptions = {}): Promise<void> {
  if (patch.title !== undefined) patch.title = requireText(patch.title, 'Title');
  const extra: Partial<Goal> = {};
  if (patch.status === 'completed') extra.completedAt = new Date().toISOString();
  await db.goals.update(id, { ...patch, ...extra, updatedAt: new Date().toISOString() });
  if (!opts.silent) await logActivity('objectives', 'goal.updated', `Updated goal “${patch.title ?? (await db.goals.get(id))?.title ?? ''}”`, { type: 'goal', id }, opts.now);
}

export async function deleteGoal(id: string): Promise<void> {
  const g = await db.goals.get(id);
  await db.transaction('rw', [db.goals, db.objectives, db.milestones, db.tasks, db.activityLogs, db.progressSnapshots], async () => {
    const objectives = await db.objectives.where('goalId').equals(id).toArray();
    for (const o of objectives) await deleteObjectiveInTx(o.id);
    await db.goals.delete(id);
    await clearGoalLinks('goalId', id);
    await db.progressSnapshots.where('[entityType+entityId]').equals(['goal', id]).delete();
    await logActivity('objectives', 'goal.deleted', `Deleted goal “${g?.title ?? ''}”`);
  });
}

async function clearGoalLinks(field: 'goalId' | 'objectiveId' | 'milestoneId', id: string) {
  const tasks = await db.tasks.toArray();
  for (const t of tasks) {
    if (t.links[field] === id) {
      const links = { ...t.links };
      delete links[field];
      await db.tasks.update(t.id, { links });
    }
  }
}

export async function addReviewNote(kind: 'goal' | 'objective', id: string, text: string): Promise<void> {
  const note: ReviewNote = { id: uid(), at: new Date().toISOString(), text: requireText(text, 'Review note') };
  if (kind === 'goal') {
    const g = await db.goals.get(id);
    if (g) await db.goals.update(id, { reviewNotes: [...g.reviewNotes, note], updatedAt: note.at });
  } else {
    const o = await db.objectives.get(id);
    if (o) await db.objectives.update(id, { reviewNotes: [...o.reviewNotes, note], updatedAt: note.at });
  }
  await logActivity('objectives', 'review.added', `Added a review note`, { type: kind, id });
}

/* ---------------------------- Objectives --------------------------- */

export async function createObjective(input: Partial<Objective> & { goalId: string; title: string }, opts: WriteOptions = {}): Promise<Objective> {
  if (!(await db.goals.get(input.goalId))) throw new ValidationError('Goal not found.');
  const count = await db.objectives.where('goalId').equals(input.goalId).count();
  const o = stamp<Omit<Objective, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      goalId: input.goalId,
      title: requireText(input.title, 'Title'),
      description: input.description ?? '',
      status: input.status ?? 'active',
      weight: input.weight ?? 1,
      targetDate: input.targetDate ?? null,
      reviewNotes: [],
      completedAt: null,
      order: input.order ?? count,
    },
    opts.now,
  ) as Objective;
  await db.objectives.add(o);
  if (!opts.silent) await logActivity('objectives', 'objective.created', `Created objective “${o.title}”`, { type: 'objective', id: o.id }, opts.now);
  return o;
}

export async function updateObjective(id: string, patch: Partial<Objective>): Promise<void> {
  if (patch.title !== undefined) patch.title = requireText(patch.title, 'Title');
  if (patch.weight !== undefined && !(patch.weight >= 0)) throw new ValidationError('Weight must be zero or more.');
  await db.objectives.update(id, { ...patch, updatedAt: new Date().toISOString() });
  await syncMilestones();
}

async function deleteObjectiveInTx(id: string) {
  const ms = await db.milestones.where('objectiveId').equals(id).toArray();
  for (const m of ms) {
    await db.milestones.delete(m.id);
    await clearGoalLinks('milestoneId', m.id);
  }
  await db.objectives.delete(id);
  await clearGoalLinks('objectiveId', id);
}

export async function deleteObjective(id: string): Promise<void> {
  await db.transaction('rw', [db.objectives, db.milestones, db.tasks], () => deleteObjectiveInTx(id));
  await logActivity('objectives', 'objective.deleted', 'Deleted an objective');
}

/* ---------------------------- Milestones --------------------------- */

async function assertNoMilestoneCycle(id: string, dependsOn: string[]) {
  const all = await db.milestones.toArray();
  const edges = all.filter((m) => m.id !== id).flatMap((m) => m.dependsOn.map((d) => ({ from: d, to: m.id })));
  for (const d of dependsOn) {
    const cycle = findCycle(edges, { from: d, to: id });
    if (cycle) throw new ValidationError('That prerequisite would create a circular dependency between milestones.');
    edges.push({ from: d, to: id });
  }
}

export async function createMilestone(input: Partial<Milestone> & { objectiveId: string; title: string }, opts: WriteOptions = {}): Promise<Milestone> {
  if (!(await db.objectives.get(input.objectiveId))) throw new ValidationError('Objective not found.');
  const count = await db.milestones.where('objectiveId').equals(input.objectiveId).count();
  const m = stamp<Omit<Milestone, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      objectiveId: input.objectiveId,
      title: requireText(input.title, 'Title'),
      description: input.description ?? '',
      weight: input.weight ?? 1,
      criteria: input.criteria ?? { type: 'tasks' },
      dueDate: input.dueDate ?? null,
      dependsOn: input.dependsOn ?? [],
      completedAt: null,
      manualDone: false,
      order: input.order ?? count,
    },
    opts.now,
  ) as Milestone;
  await assertNoMilestoneCycle(m.id, m.dependsOn);
  await db.milestones.add(m);
  if (!opts.silent) await logActivity('objectives', 'milestone.created', `Created milestone “${m.title}”`, { type: 'milestone', id: m.id }, opts.now);
  await syncMilestones(opts);
  return m;
}

export async function updateMilestone(id: string, patch: Partial<Milestone>, opts: WriteOptions = {}): Promise<void> {
  if (patch.title !== undefined) patch.title = requireText(patch.title, 'Title');
  if (patch.dependsOn) await assertNoMilestoneCycle(id, patch.dependsOn);
  await db.milestones.update(id, { ...patch, updatedAt: new Date().toISOString() });
  await syncMilestones(opts);
}

export async function deleteMilestone(id: string): Promise<void> {
  await db.transaction('rw', [db.milestones, db.tasks], async () => {
    await db.milestones.delete(id);
    await clearGoalLinks('milestoneId', id);
    for (const m of await db.milestones.toArray()) {
      if (m.dependsOn.includes(id)) await db.milestones.update(m.id, { dependsOn: m.dependsOn.filter((d) => d !== id) });
    }
  });
  await syncMilestones();
}

/** Update a metric milestone's current value (also used by automations). */
export async function setMilestoneMetric(id: string, value: number, opts: WriteOptions = {}): Promise<void> {
  const m = await db.milestones.get(id);
  if (!m || m.criteria.type !== 'metric') throw new ValidationError('Milestone is not metric-based.');
  await updateMilestone(id, { criteria: { ...m.criteria, currentValue: value } }, opts);
  await logActivity('objectives', 'milestone.metric', `Updated “${m.title}” to ${value} ${m.criteria.unit}`, { type: 'milestone', id }, opts.now);
}

/**
 * Recomputes milestone completion from the underlying records (Goal Engine), stamps
 * completedAt on newly completed milestones, clears it on regressions, writes one progress
 * snapshot per entity per day, and emits `milestone.completed` events.
 */
export async function syncMilestones(opts: WriteOptions = {}): Promise<string[]> {
  const now = opts.now ?? new Date();
  const iso = now.toISOString();
  const today = localDate(now);
  // Snapshots record what progress actually was on a day. A backdated recompute (for example
  // logging an old completion) only knows today's state, so it must not write a past snapshot.
  const recordSnapshots = today === localDate(new Date());
  const inputs = await progressInputs();
  const [milestones, objectives, goals] = await Promise.all([db.milestones.toArray(), db.objectives.toArray(), db.goals.toArray()]);
  const newlyDone: Milestone[] = [];
  await db.transaction('rw', [db.milestones, db.progressSnapshots, db.activityLogs, db.objectives], async () => {
    for (const m of milestones) {
      const p = milestoneProgress(m, inputs);
      if (p.done && !m.completedAt) {
        m.completedAt = iso;
        await db.milestones.update(m.id, { completedAt: iso, updatedAt: iso });
        newlyDone.push(m);
        await logActivity('objectives', 'milestone.completed', `Milestone reached: “${m.title}”`, { type: 'milestone', id: m.id }, now);
      } else if (!p.done && m.completedAt) {
        m.completedAt = null;
        await db.milestones.update(m.id, { completedAt: null, updatedAt: iso });
      }
      if (recordSnapshots) await snapshot('milestone', m.id, today, p.value);
    }
    for (const o of objectives) {
      const p = objectiveProgress(o, milestones, inputs);
      if (recordSnapshots && p.value != null) await snapshot('objective', o.id, today, p.value);
    }
    for (const g of goals) {
      const p = goalProgress(g, objectives, milestones, inputs);
      if (recordSnapshots && p.value != null) await snapshot('goal', g.id, today, p.value);
    }
  });
  for (const m of newlyDone) await emit('milestone.completed', { type: 'milestone', id: m.id }, { title: m.title, objectiveId: m.objectiveId }, opts.depth ?? 0);
  return newlyDone.map((m) => m.id);
}

async function snapshot(entityType: ProgressSnapshot['entityType'], entityId: string, date: string, value: number) {
  const existing = await db.progressSnapshots.where('[entityType+entityId]').equals([entityType, entityId]).filter((s) => s.date === date).first();
  const v = Math.round(value * 10) / 10;
  if (existing) {
    if (existing.value !== v) await db.progressSnapshots.update(existing.id, { value: v });
  } else {
    await db.progressSnapshots.add({ id: uid(), entityType, entityId, date, value: v });
  }
}
