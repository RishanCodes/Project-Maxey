/**
 * ENGINE VIII — Goal Engine
 *
 * Represents goals, objectives, milestones, tasks, projects and skills as dependency graphs.
 * Pure functions: callers pass records in, get computed results out. The repository applies
 * results inside database transactions.
 */
import type {
  AcademicRecord,
  Milestone,
  Objective,
  Goal,
  SkillDependency,
  SkillNode,
  SkillState,
  Task,
  ProjectItem,
} from '@/db/types';
import { SKILL_STATES } from '@/db/types';
import { clamp } from '@/lib/time';

export interface Edge {
  /** prerequisite */
  from: string;
  /** dependent */
  to: string;
}

/* ------------------------------------------------------------------ */
/* Graph primitives                                                     */
/* ------------------------------------------------------------------ */

/**
 * Returns the cycle (as a list of ids) that adding `candidate` would create, or null.
 * A cycle exists if `candidate.from` is reachable from `candidate.to`.
 */
export function findCycle(edges: Edge[], candidate: Edge): string[] | null {
  if (candidate.from === candidate.to) return [candidate.from, candidate.to];
  const out = new Map<string, string[]>();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push(e.to);
  }
  // DFS from candidate.to looking for candidate.from
  const stack: { node: string; path: string[] }[] = [{ node: candidate.to, path: [candidate.to] }];
  const seen = new Set<string>();
  while (stack.length) {
    const { node, path } = stack.pop()!;
    if (node === candidate.from) return [candidate.from, ...path];
    if (seen.has(node)) continue;
    seen.add(node);
    for (const next of out.get(node) ?? []) stack.push({ node: next, path: [...path, next] });
  }
  return null;
}

/** Returns ids involved in any cycle in an existing graph (used by integrity checks). */
export function detectCycles(nodes: string[], edges: Edge[]): string[][] {
  const out = new Map<string, string[]>();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push(e.to);
  }
  const WHITE = 0,
    GREY = 1,
    BLACK = 2;
  const color = new Map<string, number>(nodes.map((n) => [n, WHITE]));
  const cycles: string[][] = [];
  const path: string[] = [];
  const visit = (n: string) => {
    color.set(n, GREY);
    path.push(n);
    for (const m of out.get(n) ?? []) {
      const c = color.get(m) ?? WHITE;
      if (c === GREY) cycles.push([...path.slice(path.indexOf(m)), m]);
      else if (c === WHITE) visit(m);
    }
    path.pop();
    color.set(n, BLACK);
  };
  for (const n of nodes) if ((color.get(n) ?? WHITE) === WHITE) visit(n);
  return cycles;
}

/** Kahn topological order; nodes in cycles are appended at the end. */
export function topoSort(nodes: string[], edges: Edge[]): string[] {
  const indeg = new Map(nodes.map((n) => [n, 0]));
  const out = new Map<string, string[]>();
  for (const e of edges) {
    if (!indeg.has(e.to) || !indeg.has(e.from)) continue;
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push(e.to);
  }
  const q = nodes.filter((n) => indeg.get(n) === 0);
  const order: string[] = [];
  while (q.length) {
    const n = q.shift()!;
    order.push(n);
    for (const m of out.get(n) ?? []) {
      indeg.set(m, (indeg.get(m) ?? 0) - 1);
      if (indeg.get(m) === 0) q.push(m);
    }
  }
  for (const n of nodes) if (!order.includes(n)) order.push(n);
  return order;
}

/** Number of nodes transitively depending on each node. */
export function downstreamCounts(edges: Edge[]): Map<string, number> {
  const out = new Map<string, string[]>();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push(e.to);
  }
  const memo = new Map<string, Set<string>>();
  const reach = (n: string, visiting: Set<string>): Set<string> => {
    if (memo.has(n)) return memo.get(n)!;
    if (visiting.has(n)) return new Set();
    visiting.add(n);
    const s = new Set<string>();
    for (const m of out.get(n) ?? []) {
      s.add(m);
      for (const x of reach(m, visiting)) s.add(x);
    }
    visiting.delete(n);
    memo.set(n, s);
    return s;
  };
  const res = new Map<string, number>();
  for (const n of out.keys()) res.set(n, reach(n, new Set()).size);
  return res;
}

/* ------------------------------------------------------------------ */
/* Tasks                                                                */
/* ------------------------------------------------------------------ */

export function taskEdges(tasks: Task[]): Edge[] {
  const edges: Edge[] = [];
  for (const t of tasks) for (const d of t.dependsOn) edges.push({ from: d, to: t.id });
  return edges;
}

export const isClosed = (t: Pick<Task, 'status'>) => t.status === 'done' || t.status === 'cancelled';

/** Ids of the unfinished prerequisites that block `task`. Missing prerequisites are ignored. */
export function blockingTasks(task: Task, byId: Map<string, Task>): Task[] {
  return task.dependsOn.map((id) => byId.get(id)).filter((t): t is Task => !!t && !isClosed(t));
}

export function isTaskBlocked(task: Task, byId: Map<string, Task>): boolean {
  if (blockingTasks(task, byId).length > 0) return true;
  // A parent task is not blocked by its own subtasks; subtasks are separate work items.
  return false;
}

export interface Bottleneck {
  task: Task;
  blockedCount: number;
  blockedTitles: string[];
}

/** Unfinished tasks ranked by how much unfinished work is waiting on them. */
export function findBottlenecks(tasks: Task[], limit = 5): Bottleneck[] {
  const open = tasks.filter((t) => !isClosed(t));
  const openIds = new Set(open.map((t) => t.id));
  const edges = taskEdges(open).filter((e) => openIds.has(e.from));
  const counts = downstreamCounts(edges);
  const byId = new Map(open.map((t) => [t.id, t]));
  const direct = new Map<string, string[]>();
  for (const e of edges) {
    if (!direct.has(e.from)) direct.set(e.from, []);
    direct.get(e.from)!.push(byId.get(e.to)?.title ?? '');
  }
  return [...counts.entries()]
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, c]) => ({ task: byId.get(id)!, blockedCount: c, blockedTitles: direct.get(id) ?? [] }))
    .filter((b) => !!b.task);
}

/* ------------------------------------------------------------------ */
/* Milestones, objectives, goals                                        */
/* ------------------------------------------------------------------ */

export interface ProgressInputs {
  tasks: Task[];
  skillNodes: SkillNode[];
  academicRecords: AcademicRecord[];
}

export interface MilestoneProgress {
  value: number; // 0–100
  done: boolean;
  basis: string;
}

export function milestoneProgress(m: Milestone, inputs: ProgressInputs): MilestoneProgress {
  const c = m.criteria;
  switch (c.type) {
    case 'manual':
      return { value: m.manualDone ? 100 : 0, done: m.manualDone, basis: m.manualDone ? 'Marked complete' : 'Not marked complete' };
    case 'tasks': {
      const linked = inputs.tasks.filter((t) => t.links.milestoneId === m.id && t.status !== 'cancelled');
      if (!linked.length) return { value: 0, done: false, basis: 'No linked actions yet' };
      const done = linked.filter((t) => t.status === 'done').length;
      const value = (done / linked.length) * 100;
      return { value, done: done === linked.length, basis: `${done} of ${linked.length} actions done` };
    }
    case 'metric': {
      const span = c.targetValue - c.startValue;
      const value = span === 0 ? (c.currentValue >= c.targetValue ? 100 : 0) : clamp(((c.currentValue - c.startValue) / span) * 100, 0, 100);
      return { value, done: value >= 100, basis: `${c.currentValue} / ${c.targetValue} ${c.unit}`.trim() };
    }
    case 'skill': {
      const node = inputs.skillNodes.find((n) => n.id === c.skillNodeId);
      if (!node) return { value: 0, done: false, basis: 'Linked skill not found' };
      const cur = SKILL_STATES.indexOf(node.state);
      const target = SKILL_STATES.indexOf(c.targetState);
      // locked/available contribute nothing; progress counts from 'learning'.
      const base = SKILL_STATES.indexOf('available');
      const value = target <= base ? (cur >= target ? 100 : 0) : clamp(((cur - base) / (target - base)) * 100, 0, 100);
      return { value, done: cur >= target, basis: `${node.title}: ${node.state} (target ${c.targetState})` };
    }
    case 'academic': {
      const r = inputs.academicRecords.find((x) => x.id === c.academicRecordId);
      if (!r) return { value: 0, done: false, basis: 'Linked academic record not found' };
      if (r.score == null || !r.maxScore) return { value: 0, done: false, basis: `${r.title}: not graded yet` };
      const pct = (r.score / r.maxScore) * 100;
      const value = clamp((pct / c.targetPercent) * 100, 0, 100);
      return { value, done: pct >= c.targetPercent, basis: `${r.title}: ${pct.toFixed(0)}% (target ${c.targetPercent}%)` };
    }
  }
}

export function weightedMean(items: { value: number; weight: number }[]): number | null {
  const valid = items.filter((i) => i.weight > 0);
  const w = valid.reduce((a, b) => a + b.weight, 0);
  if (!valid.length || w === 0) return null;
  return valid.reduce((a, b) => a + b.value * b.weight, 0) / w;
}

export interface ObjectiveProgress {
  value: number | null;
  milestones: { milestone: Milestone; progress: MilestoneProgress; blocked: boolean }[];
}

export function objectiveProgress(o: Objective, milestones: Milestone[], inputs: ProgressInputs): ObjectiveProgress {
  const ms = milestones.filter((m) => m.objectiveId === o.id).sort((a, b) => a.order - b.order);
  const all = new Map(milestones.map((m) => [m.id, m]));
  const progressById = new Map(ms.map((m) => [m.id, milestoneProgress(m, inputs)]));
  const rows = ms.map((m) => {
    const progress = progressById.get(m.id)!;
    const blocked = !progress.done && m.dependsOn.some((d) => {
      const dep = all.get(d);
      if (!dep) return false;
      const p = progressById.get(d) ?? milestoneProgress(dep, inputs);
      return !p.done;
    });
    return { milestone: m, progress, blocked };
  });
  return { value: weightedMean(rows.map((r) => ({ value: r.progress.value, weight: r.milestone.weight }))), milestones: rows };
}

export interface GoalProgress {
  value: number | null;
  objectives: { objective: Objective; progress: ObjectiveProgress }[];
}

export function goalProgress(g: Goal, objectives: Objective[], milestones: Milestone[], inputs: ProgressInputs): GoalProgress {
  const os = objectives.filter((o) => o.goalId === g.id).sort((a, b) => a.order - b.order);
  const rows = os.map((o) => ({ objective: o, progress: objectiveProgress(o, milestones, inputs) }));
  const value = weightedMean(
    rows.filter((r) => r.progress.value != null).map((r) => ({ value: r.progress.value!, weight: r.objective.weight })),
  );
  return { value, objectives: rows };
}

export interface BlockedObjective {
  objective: Objective;
  goal: Goal | undefined;
  reasons: string[];
}

/**
 * Objectives that cannot move forward: every unfinished milestone is blocked by an unfinished
 * prerequisite, or no unfinished milestone has any actionable (unblocked, open) linked task.
 */
export function findBlockedObjectives(goals: Goal[], objectives: Objective[], milestones: Milestone[], inputs: ProgressInputs): BlockedObjective[] {
  const taskById = new Map(inputs.tasks.map((t) => [t.id, t]));
  const out: BlockedObjective[] = [];
  for (const o of objectives) {
    if (o.status !== 'active') continue;
    const p = objectiveProgress(o, milestones, inputs);
    const open = p.milestones.filter((r) => !r.progress.done);
    if (!open.length) continue;
    const reasons: string[] = [];
    if (open.every((r) => r.blocked)) {
      reasons.push(`All ${open.length} open milestone(s) wait on unfinished prerequisite milestones.`);
    } else {
      const actionable = open.filter((r) => !r.blocked);
      const taskBased = actionable.filter((r) => r.milestone.criteria.type === 'tasks');
      const stuck = taskBased.filter((r) => {
        const linked = inputs.tasks.filter((t) => t.links.milestoneId === r.milestone.id && !isClosed(t));
        return linked.length > 0 && linked.every((t) => isTaskBlocked(t, taskById));
      });
      if (taskBased.length && stuck.length === taskBased.length && taskBased.length === actionable.length) {
        reasons.push(`Every open action is waiting on another unfinished task (${stuck.map((s) => s.milestone.title).join(', ')}).`);
      }
      const empty = actionable.filter(
        (r) => r.milestone.criteria.type === 'tasks' && !inputs.tasks.some((t) => t.links.milestoneId === r.milestone.id && !isClosed(t)),
      );
      if (empty.length === actionable.length && empty.length > 0) {
        reasons.push(`No open actions are linked to the next milestone(s): ${empty.map((e) => e.milestone.title).join(', ')}.`);
      }
    }
    if (reasons.length) out.push({ objective: o, goal: goals.find((g) => g.id === o.goalId), reasons });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Skills                                                               */
/* ------------------------------------------------------------------ */

export function skillEdges(deps: SkillDependency[]): Edge[] {
  return deps.map((d) => ({ from: d.fromId, to: d.toId }));
}

export function prerequisitesOf(nodeId: string, deps: SkillDependency[]): string[] {
  return deps.filter((d) => d.toId === nodeId).map((d) => d.fromId);
}

export function prerequisitesMet(nodeId: string, nodes: Map<string, SkillNode>, deps: SkillDependency[]): boolean {
  return prerequisitesOf(nodeId, deps).every((p) => nodes.get(p)?.state === 'mastered');
}

export interface SkillStateChange {
  nodeId: string;
  from: SkillState;
  to: SkillState;
  reason: string;
}

/**
 * Derives locked/available states from prerequisites.
 * - Locked nodes whose prerequisites are all mastered become available (an unlock).
 * - Available nodes with unmet prerequisites become locked again.
 * - Nodes with recorded progress (learning, practicing, mastered) keep it; history is not erased.
 */
export function recomputeSkillStates(nodes: SkillNode[], deps: SkillDependency[]): SkillStateChange[] {
  const map = new Map(nodes.map((n) => [n.id, { ...n }]));
  const order = topoSort(nodes.map((n) => n.id), skillEdges(deps));
  const changes: SkillStateChange[] = [];
  for (const id of order) {
    const n = map.get(id);
    if (!n) continue;
    const met = prerequisitesMet(id, map, deps);
    if (n.state === 'locked' && met) {
      const prereqs = prerequisitesOf(id, deps).map((p) => map.get(p)?.title).filter(Boolean);
      changes.push({ nodeId: id, from: 'locked', to: 'available', reason: prereqs.length ? `Prerequisites mastered: ${prereqs.join(', ')}` : 'No prerequisites' });
      n.state = 'available';
    } else if (n.state === 'available' && !met) {
      changes.push({ nodeId: id, from: 'available', to: 'locked', reason: 'A prerequisite is not mastered yet' });
      n.state = 'locked';
    }
  }
  return changes;
}

export interface MasteryCheck {
  ok: boolean;
  missing: string[];
}

/** Mastery is earned through requirements and assessments, never through task completion alone. */
export function canMaster(node: SkillNode, assessments: { nodeId: string; score: number; passed: boolean }[], nodes: Map<string, SkillNode>, deps: SkillDependency[]): MasteryCheck {
  const missing: string[] = [];
  if (!prerequisitesMet(node.id, nodes, deps)) missing.push('All prerequisite skills must be mastered first.');
  if (!node.requirements.length) missing.push('Add at least one mastery requirement (assessment, practice time or checklist) so mastery can be demonstrated.');
  for (const r of node.requirements) {
    if (r.type === 'assessment') {
      const best = assessments.filter((a) => a.nodeId === node.id && a.passed).reduce((m, a) => Math.max(m, a.score), -1);
      if (best < r.target) missing.push(`${r.text}: needs a passed assessment scoring ≥ ${r.target} (best so far ${best < 0 ? 'none' : best}).`);
    } else if (r.type === 'practice') {
      if (node.practiceMinutes < r.target) missing.push(`${r.text}: ${node.practiceMinutes}/${r.target} practice minutes logged.`);
    } else if (!r.met) {
      missing.push(`${r.text}: not confirmed yet.`);
    }
  }
  return { ok: missing.length === 0, missing };
}

/* ------------------------------------------------------------------ */
/* Projects                                                             */
/* ------------------------------------------------------------------ */

export function projectItemBlocked(item: ProjectItem, items: Map<string, ProjectItem>): boolean {
  return item.dependsOn.some((d) => {
    const x = items.get(d);
    return !!x && x.status !== 'done' && x.status !== 'wont_do';
  });
}
