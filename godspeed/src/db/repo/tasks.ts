import { db } from '../db';
import type { Task, TaskLinks, TimeLog } from '../types';
import { emit } from '@/core/events';
import { findCycle, taskEdges } from '@/core/engines/goal';
import { durationKey, hoursKey, observeDuration, observeHour, observePostpone, postponeKey } from '@/core/engines/learning';
import { getPrefs, logActivity, stamp, ValidationError, type WriteOptions, requireText } from './base';
import { syncMilestones } from './objectives';

export type TaskInput = Partial<Omit<Task, 'id' | 'createdAt' | 'updatedAt'>> & { title: string };

export function newTask(input: TaskInput, now = new Date()): Task {
  return stamp<Omit<Task, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      title: requireText(input.title, 'Title'),
      notes: input.notes ?? '',
      status: input.status ?? 'todo',
      kind: input.kind ?? 'task',
      importance: input.importance ?? 3,
      energy: input.energy ?? 'medium',
      category: input.category ?? 'Personal',
      tags: input.tags ?? [],
      estimateMinutes: input.estimateMinutes ?? null,
      actualMinutes: input.actualMinutes ?? null,
      timeLogs: input.timeLogs ?? [],
      deadline: input.deadline ?? null,
      availableFrom: input.availableFrom ?? null,
      scheduledStart: input.scheduledStart ?? null,
      scheduledEnd: input.scheduledEnd ?? null,
      scheduledBlocks: input.scheduledBlocks ?? [],
      splittable: input.splittable ?? true,
      dependsOn: input.dependsOn ?? [],
      parentId: input.parentId ?? null,
      links: input.links ?? {},
      routineId: input.routineId ?? null,
      occurrenceDate: input.occurrenceDate ?? null,
      postponeCount: input.postponeCount ?? 0,
      urgencyBoost: input.urgencyBoost ?? 0,
      completedAt: input.completedAt ?? null,
      order: input.order ?? now.getTime(),
      sample: input.sample,
    },
    now,
  ) as Task;
}

async function assertNoTaskCycle(taskId: string, dependsOn: string[]) {
  if (!dependsOn.length) return;
  const all = await db.tasks.toArray();
  const others = all.filter((t) => t.id !== taskId);
  const edges = taskEdges(others);
  for (const d of dependsOn) {
    if (d === taskId) throw new ValidationError('A task cannot depend on itself.');
    const cycle = findCycle(edges, { from: d, to: taskId });
    if (cycle) {
      const byId = new Map(all.map((t) => [t.id, t.title]));
      throw new ValidationError(`That dependency would create a loop: ${cycle.map((id) => byId.get(id) ?? 'this task').join(' → ')}.`);
    }
    edges.push({ from: d, to: taskId });
  }
}

export async function createTask(input: TaskInput, opts: WriteOptions = {}): Promise<Task> {
  const task = newTask(input, opts.now);
  await assertNoTaskCycle(task.id, task.dependsOn);
  await db.transaction('rw', [db.tasks, db.activityLogs, db.projects], async () => {
    await db.tasks.add(task);
    if (task.links.projectId) await db.projects.update(task.links.projectId, { lastActivityAt: task.createdAt });
    if (!opts.silent) await logActivity('planner', 'task.created', `Created task “${task.title}”`, { type: 'task', id: task.id }, opts.now);
  });
  await emit('task.created', { type: 'task', id: task.id }, { title: task.title, category: task.category, kind: task.kind }, opts.depth ?? 0);
  return task;
}

export async function updateTask(id: string, patch: Partial<Task>, opts: WriteOptions = {}): Promise<Task> {
  const cur = await db.tasks.get(id);
  if (!cur) throw new ValidationError('Task not found.');
  if (patch.title !== undefined) patch.title = requireText(patch.title, 'Title');
  if (patch.dependsOn) await assertNoTaskCycle(id, patch.dependsOn);
  const next: Task = { ...cur, ...patch, id, updatedAt: (opts.now ?? new Date()).toISOString() };
  if (patch.status && patch.status !== 'done' && cur.status === 'done') next.completedAt = null;
  await db.transaction('rw', [db.tasks, db.activityLogs, db.projects], async () => {
    await db.tasks.put(next);
    if (next.links.projectId) await db.projects.update(next.links.projectId, { lastActivityAt: next.updatedAt });
    if (!opts.silent) await logActivity('planner', 'task.updated', `Updated task “${next.title}”`, { type: 'task', id }, opts.now);
  });
  await emit('task.updated', { type: 'task', id }, { fields: Object.keys(patch), deadlineChanged: 'deadline' in patch }, opts.depth ?? 0);
  if (next.links.milestoneId || cur.links.milestoneId) await syncMilestones(opts);
  return next;
}

/**
 * Completes a task: records actual duration, feeds the Adaptive Learning Engine, cascades
 * through milestones/objectives (Goal Engine), credits linked skill practice time, touches
 * the linked project, and emits `task.completed`.
 */
export async function completeTask(id: string, input: { actualMinutes?: number | null } = {}, opts: WriteOptions = {}): Promise<Task> {
  const now = opts.now ?? new Date();
  const cur = await db.tasks.get(id);
  if (!cur) throw new ValidationError('Task not found.');
  if (cur.status === 'done') return cur;
  const logged = cur.timeLogs.reduce((a, b) => a + b.minutes, 0);
  const actual = input.actualMinutes != null && input.actualMinutes > 0 ? Math.round(input.actualMinutes) : logged > 0 ? logged : null;
  const iso = now.toISOString();
  const next: Task = { ...cur, status: 'done', completedAt: iso, actualMinutes: actual, updatedAt: iso };
  const prefs = await getPrefs();

  await db.transaction('rw', [db.tasks, db.activityLogs, db.projects, db.learnedPreferences, db.skillNodes, db.academicRecords], async () => {
    await db.tasks.put(next);
    // Adaptive learning
    if (prefs.learning.enabled) {
      if (actual) {
        const ck = durationKey('category', cur.category);
        const kk = durationKey('kind', cur.kind);
        const [cp, kp] = await Promise.all([db.learnedPreferences.get(ck), db.learnedPreferences.get(kk)]);
        await db.learnedPreferences.put(observeDuration(cp, ck, cur.category, cur.estimateMinutes, actual, prefs.learning.alpha, iso));
        await db.learnedPreferences.put(observeDuration(kp, kk, `${cur.kind} (kind)`, cur.estimateMinutes, actual, prefs.learning.alpha, iso));
      }
      const hk = hoursKey(cur.category);
      await db.learnedPreferences.put(observeHour(await db.learnedPreferences.get(hk), cur.category, now.getHours(), iso));
      const pk = postponeKey(cur.category);
      await db.learnedPreferences.put(observePostpone(await db.learnedPreferences.get(pk), cur.category, cur.postponeCount > 0, iso));
    }
    if (cur.links.projectId) await db.projects.update(cur.links.projectId, { lastActivityAt: iso });
    if (cur.links.skillNodeId && actual) {
      const node = await db.skillNodes.get(cur.links.skillNodeId);
      if (node) await db.skillNodes.update(node.id, { practiceMinutes: node.practiceMinutes + actual, updatedAt: iso });
    }
    if (cur.links.academicRecordId) {
      const rec = await db.academicRecords.get(cur.links.academicRecordId);
      if (rec && rec.status === 'upcoming') await db.academicRecords.update(rec.id, { status: 'in_progress', updatedAt: iso });
    }
    if (!opts.silent) await logActivity('planner', 'task.completed', `Completed “${cur.title}”${actual ? ` in ${actual} min` : ''}`, { type: 'task', id }, now);
  });
  await syncMilestones(opts);
  await emit('task.completed', { type: 'task', id }, { title: cur.title, category: cur.category, kind: cur.kind, actualMinutes: actual }, opts.depth ?? 0);
  return next;
}

export async function reopenTask(id: string, opts: WriteOptions = {}): Promise<Task> {
  return updateTask(id, { status: 'todo', completedAt: null }, opts);
}

export async function postponeTask(id: string, until: Date, opts: WriteOptions = {}): Promise<Task> {
  const cur = await db.tasks.get(id);
  if (!cur) throw new ValidationError('Task not found.');
  const iso = (opts.now ?? new Date()).toISOString();
  const prefs = await getPrefs();
  const next = await updateTask(
    id,
    { availableFrom: until.toISOString(), postponeCount: cur.postponeCount + 1, scheduledStart: null, scheduledEnd: null, scheduledBlocks: [] },
    { ...opts, silent: true },
  );
  if (prefs.learning.enabled) {
    const pk = postponeKey(cur.category);
    await db.learnedPreferences.put(observePostpone(await db.learnedPreferences.get(pk), cur.category, true, iso));
  }
  await logActivity('planner', 'task.postponed', `Postponed “${cur.title}” until ${until.toLocaleDateString()}`, { type: 'task', id }, opts.now);
  return next;
}

export async function deleteTask(id: string, opts: WriteOptions = {}): Promise<void> {
  const cur = await db.tasks.get(id);
  if (!cur) return;
  await db.transaction('rw', [db.tasks, db.activityLogs], async () => {
    const subtasks = await db.tasks.where('parentId').equals(id).toArray();
    const ids = [id, ...subtasks.map((s) => s.id)];
    await db.tasks.bulkDelete(ids);
    // Remove dangling dependency references.
    const dependents = (await db.tasks.toArray()).filter((t) => t.dependsOn.some((d) => ids.includes(d)));
    for (const t of dependents) await db.tasks.update(t.id, { dependsOn: t.dependsOn.filter((d) => !ids.includes(d)) });
    if (!opts.silent) await logActivity('planner', 'task.deleted', `Deleted task “${cur.title}”`, null, opts.now);
  });
  await emit('task.deleted', { type: 'task', id }, {}, opts.depth ?? 0);
  if (cur.links.milestoneId) await syncMilestones(opts);
}

export async function logTime(id: string, log: TimeLog, opts: WriteOptions = {}): Promise<Task> {
  const cur = await db.tasks.get(id);
  if (!cur) throw new ValidationError('Task not found.');
  return updateTask(id, { timeLogs: [...cur.timeLogs, log], status: cur.status === 'todo' || cur.status === 'inbox' ? 'in_progress' : cur.status }, { ...opts, silent: true });
}

export async function linkTask(id: string, links: TaskLinks, opts: WriteOptions = {}): Promise<Task> {
  const cur = await db.tasks.get(id);
  if (!cur) throw new ValidationError('Task not found.');
  return updateTask(id, { links: { ...cur.links, ...links } }, opts);
}

/** Quick capture: parses a single line into a task (or inbox item). Recognises `!1–!5`, `#tag`, `~30m`, `@today`/`@tomorrow`. */
export function parseQuickCapture(text: string, now = new Date()): TaskInput {
  let title = text.trim();
  const out: TaskInput = { title: '', status: 'inbox' };
  const imp = title.match(/(?:^|\s)!([1-5])(?=\s|$)/);
  if (imp) {
    out.importance = Number(imp[1]) as Task['importance'];
    title = title.replace(imp[0], ' ');
  }
  const est = title.match(/(?:^|\s)~(\d+)(m|min|h)?(?=\s|$)/);
  if (est) {
    const n = Number(est[1]);
    out.estimateMinutes = est[2] === 'h' ? n * 60 : n;
    title = title.replace(est[0], ' ');
  }
  const due = title.match(/(?:^|\s)@(today|tomorrow|\d{4}-\d{2}-\d{2})(?=\s|$)/);
  if (due) {
    const d = new Date(now);
    if (due[1] === 'tomorrow') d.setDate(d.getDate() + 1);
    else if (due[1] !== 'today') {
      const [y, m, dd] = due[1].split('-').map(Number);
      d.setFullYear(y, m - 1, dd);
    }
    d.setHours(23, 59, 0, 0);
    out.deadline = d.toISOString();
    out.status = 'todo';
    title = title.replace(due[0], ' ');
  }
  const tags = [...title.matchAll(/(?:^|\s)#([\w-]+)/g)].map((m) => m[1]);
  if (tags.length) {
    out.tags = tags;
    title = title.replace(/(?:^|\s)#[\w-]+/g, ' ');
  }
  out.title = title.replace(/\s+/g, ' ').trim();
  return out;
}
