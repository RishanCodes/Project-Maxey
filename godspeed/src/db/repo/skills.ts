import { db } from '../db';
import type { MasteryRank, SkillAssessment, SkillDependency, SkillNode, SkillState, SkillTree } from '../types';
import { emit } from '@/core/events';
import { canMaster, findCycle, prerequisitesMet, recomputeSkillStates, skillEdges } from '@/core/engines/goal';
import { uid } from '@/lib/id';
import { localDate } from '@/lib/time';
import { logActivity, requireText, stamp, ValidationError, type WriteOptions } from './base';
import { syncMilestones } from './objectives';

export async function createSkillTree(input: Partial<SkillTree> & { title: string }, opts: WriteOptions = {}): Promise<SkillTree> {
  const t = stamp<Omit<SkillTree, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      title: requireText(input.title, 'Title'),
      description: input.description ?? '',
      category: input.category ?? 'Personal',
      domain: input.domain ?? 'general',
      useRanks: input.useRanks ?? false,
    },
    opts.now,
  ) as SkillTree;
  await db.skillTrees.add(t);
  if (!opts.silent) await logActivity('skills', 'tree.created', `Created skill tree “${t.title}”`, { type: 'skillTree', id: t.id }, opts.now);
  return t;
}

export async function updateSkillTree(id: string, patch: Partial<SkillTree>): Promise<void> {
  if (patch.title !== undefined) patch.title = requireText(patch.title, 'Title');
  await db.skillTrees.update(id, { ...patch, updatedAt: new Date().toISOString() });
}

export async function deleteSkillTree(id: string): Promise<void> {
  const t = await db.skillTrees.get(id);
  await db.transaction('rw', [db.skillTrees, db.skillNodes, db.skillDependencies, db.skillAssessments, db.tasks, db.activityLogs], async () => {
    const nodes = await db.skillNodes.where('treeId').equals(id).toArray();
    const ids = nodes.map((n) => n.id);
    await db.skillAssessments.where('nodeId').anyOf(ids).delete();
    await db.skillDependencies.where('treeId').equals(id).delete();
    await db.skillNodes.bulkDelete(ids);
    await db.skillTrees.delete(id);
    for (const task of await db.tasks.toArray()) {
      if (task.links.skillNodeId && ids.includes(task.links.skillNodeId)) {
        const links = { ...task.links };
        delete links.skillNodeId;
        await db.tasks.update(task.id, { links });
      }
    }
    await logActivity('skills', 'tree.deleted', `Deleted skill tree “${t?.title ?? ''}”`);
  });
}

export async function createSkillNode(input: Partial<SkillNode> & { treeId: string; title: string }, opts: WriteOptions = {}): Promise<SkillNode> {
  if (!(await db.skillTrees.get(input.treeId))) throw new ValidationError('Skill tree not found.');
  const n = stamp<Omit<SkillNode, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      treeId: input.treeId,
      title: requireText(input.title, 'Title'),
      description: input.description ?? '',
      position: input.position ?? { x: 0, y: 0 },
      state: 'available',
      rank: input.rank ?? null,
      requirements: input.requirements ?? [],
      resources: input.resources ?? [],
      practiceMinutes: input.practiceMinutes ?? 0,
      masteredAt: null,
      history: [],
    },
    opts.now,
  ) as SkillNode;
  await db.skillNodes.add(n);
  if (!opts.silent) await logActivity('skills', 'node.created', `Added skill “${n.title}”`, { type: 'skillNode', id: n.id }, opts.now);
  return n;
}

export async function updateSkillNode(id: string, patch: Partial<Omit<SkillNode, 'state'>>): Promise<void> {
  if (patch.title !== undefined) patch.title = requireText(patch.title, 'Title');
  await db.skillNodes.update(id, { ...patch, updatedAt: new Date().toISOString() });
}

export async function moveSkillNode(id: string, position: { x: number; y: number }): Promise<void> {
  await db.skillNodes.update(id, { position });
}

export async function deleteSkillNode(id: string): Promise<void> {
  const node = await db.skillNodes.get(id);
  if (!node) return;
  await db.transaction('rw', [db.skillNodes, db.skillDependencies, db.skillAssessments], async () => {
    await db.skillDependencies.where('fromId').equals(id).delete();
    await db.skillDependencies.where('toId').equals(id).delete();
    await db.skillAssessments.where('nodeId').equals(id).delete();
    await db.skillNodes.delete(id);
  });
  await recomputeTree(node.treeId);
}

/** Adds a prerequisite edge (from → to). Rejects cycles and cross-tree edges. */
export async function addSkillDependency(treeId: string, fromId: string, toId: string): Promise<SkillDependency> {
  if (fromId === toId) throw new ValidationError('A skill cannot be its own prerequisite.');
  const [from, to] = await Promise.all([db.skillNodes.get(fromId), db.skillNodes.get(toId)]);
  if (!from || !to || from.treeId !== treeId || to.treeId !== treeId) throw new ValidationError('Both skills must belong to this tree.');
  const deps = await db.skillDependencies.where('treeId').equals(treeId).toArray();
  if (deps.some((d) => d.fromId === fromId && d.toId === toId)) throw new ValidationError('That prerequisite already exists.');
  const cycle = findCycle(skillEdges(deps), { from: fromId, to: toId });
  if (cycle) {
    const nodes = new Map((await db.skillNodes.where('treeId').equals(treeId).toArray()).map((n) => [n.id, n.title]));
    throw new ValidationError(`Circular prerequisite rejected: ${cycle.map((c) => nodes.get(c)).join(' → ')}.`);
  }
  const dep: SkillDependency = { id: uid(), treeId, fromId, toId, createdAt: new Date().toISOString() };
  await db.skillDependencies.add(dep);
  await recomputeTree(treeId);
  return dep;
}

export async function removeSkillDependency(id: string): Promise<void> {
  const d = await db.skillDependencies.get(id);
  if (!d) return;
  await db.skillDependencies.delete(id);
  await recomputeTree(d.treeId);
}

/** Applies derived locked/available states and emits `skill.unlocked` for unlocks. */
export async function recomputeTree(treeId: string, opts: WriteOptions = {}): Promise<string[]> {
  const nodes = await db.skillNodes.where('treeId').equals(treeId).toArray();
  const deps = await db.skillDependencies.where('treeId').equals(treeId).toArray();
  const changes = recomputeSkillStates(nodes, deps);
  const iso = new Date().toISOString();
  const unlocked: string[] = [];
  await db.transaction('rw', db.skillNodes, db.activityLogs, async () => {
    for (const c of changes) {
      const n = nodes.find((x) => x.id === c.nodeId)!;
      await db.skillNodes.update(c.nodeId, { state: c.to, updatedAt: iso, history: [...n.history, { at: iso, from: c.from, to: c.to, reason: c.reason }] });
      if (c.to === 'available' && c.from === 'locked') {
        unlocked.push(c.nodeId);
        await logActivity('skills', 'skill.unlocked', `Unlocked “${n.title}” (${c.reason})`, { type: 'skillNode', id: n.id });
      }
    }
  });
  for (const id of unlocked) await emit('skill.unlocked', { type: 'skillNode', id }, { treeId, title: nodes.find((n) => n.id === id)?.title }, opts.depth ?? 0);
  return unlocked;
}

/**
 * Moves a skill to a new progress state. Locked skills cannot be started; mastery requires
 * every requirement to be demonstrated (assessments, logged practice, confirmed checklist).
 */
export async function setSkillState(id: string, to: SkillState, reason = 'Updated by you', opts: WriteOptions = {}): Promise<void> {
  const node = await db.skillNodes.get(id);
  if (!node) throw new ValidationError('Skill not found.');
  if (node.state === to) return;
  const nodes = await db.skillNodes.where('treeId').equals(node.treeId).toArray();
  const deps = await db.skillDependencies.where('treeId').equals(node.treeId).toArray();
  const map = new Map(nodes.map((n) => [n.id, n]));
  if (to === 'locked') throw new ValidationError('Locked is determined by prerequisites and cannot be set directly.');
  if (!prerequisitesMet(id, map, deps) && to !== 'available') throw new ValidationError('Master all prerequisite skills before starting this one.');
  if (to === 'mastered') {
    const assessments = await db.skillAssessments.where('nodeId').equals(id).toArray();
    const check = canMaster(node, assessments, map, deps);
    if (!check.ok) throw new ValidationError(`Mastery not demonstrated yet:\n• ${check.missing.join('\n• ')}`);
  }
  const iso = new Date().toISOString();
  await db.skillNodes.update(id, {
    state: to,
    masteredAt: to === 'mastered' ? iso : null,
    updatedAt: iso,
    history: [...node.history, { at: iso, from: node.state, to, reason }],
  });
  await logActivity('skills', 'skill.state', `“${node.title}”: ${node.state} → ${to}`, { type: 'skillNode', id }, opts.now);
  if (to === 'mastered') await emit('skill.mastered', { type: 'skillNode', id }, { title: node.title }, opts.depth ?? 0);
  await recomputeTree(node.treeId, opts);
  await syncMilestones(opts);
}

export async function recordAssessment(input: { nodeId: string; score: number; passed?: boolean; rank?: MasteryRank | null; assessor?: string; notes?: string; date?: string }): Promise<SkillAssessment> {
  if (!(input.score >= 0 && input.score <= 100)) throw new ValidationError('Score must be between 0 and 100.');
  const node = await db.skillNodes.get(input.nodeId);
  if (!node) throw new ValidationError('Skill not found.');
  const target = Math.max(0, ...node.requirements.filter((r) => r.type === 'assessment').map((r) => r.target));
  const a = stamp<Omit<SkillAssessment, 'id' | 'createdAt' | 'updatedAt'>>({
    nodeId: input.nodeId,
    date: input.date ?? localDate(),
    score: input.score,
    passed: input.passed ?? (target > 0 ? input.score >= target : input.score >= 70),
    rank: input.rank ?? null,
    assessor: input.assessor ?? 'Self',
    notes: input.notes ?? '',
  }) as SkillAssessment;
  await db.skillAssessments.add(a);
  if (a.rank) await db.skillNodes.update(node.id, { rank: a.rank });
  await logActivity('skills', 'assessment', `Assessed “${node.title}”: ${a.score}/100 ${a.passed ? '(passed)' : '(not passed)'}`, { type: 'skillNode', id: node.id });
  return a;
}

export async function addPracticeMinutes(nodeId: string, minutes: number): Promise<void> {
  const node = await db.skillNodes.get(nodeId);
  if (!node || minutes <= 0) return;
  await db.skillNodes.update(nodeId, { practiceMinutes: node.practiceMinutes + Math.round(minutes), updatedAt: new Date().toISOString() });
}

/* ------------------------- Import / export ------------------------- */

export interface SkillTreeExport {
  format: 'godspeed.skilltree';
  version: 1;
  tree: Pick<SkillTree, 'title' | 'description' | 'category' | 'domain' | 'useRanks'>;
  nodes: (Pick<SkillNode, 'title' | 'description' | 'position' | 'requirements' | 'resources'> & { ref: string })[];
  dependencies: { from: string; to: string }[];
}

export async function exportSkillTree(treeId: string): Promise<SkillTreeExport> {
  const tree = await db.skillTrees.get(treeId);
  if (!tree) throw new ValidationError('Skill tree not found.');
  const nodes = await db.skillNodes.where('treeId').equals(treeId).toArray();
  const deps = await db.skillDependencies.where('treeId').equals(treeId).toArray();
  return {
    format: 'godspeed.skilltree',
    version: 1,
    tree: { title: tree.title, description: tree.description, category: tree.category, domain: tree.domain, useRanks: tree.useRanks },
    nodes: nodes.map((n) => ({
      ref: n.id,
      title: n.title,
      description: n.description,
      position: n.position,
      requirements: n.requirements.map((r) => ({ ...r, met: false, evidence: '' })),
      resources: n.resources,
    })),
    dependencies: deps.map((d) => ({ from: d.fromId, to: d.toId })),
  };
}

/** Imports a tree as new records (fresh ids, fresh progress). Validates structure and cycles. */
export async function importSkillTree(data: unknown): Promise<SkillTree> {
  const d = data as SkillTreeExport;
  if (!d || d.format !== 'godspeed.skilltree' || !Array.isArray(d.nodes) || !Array.isArray(d.dependencies) || !d.tree?.title)
    throw new ValidationError('This file is not a GODSPEED skill tree export.');
  const refs = new Set(d.nodes.map((n) => n.ref));
  for (const e of d.dependencies) if (!refs.has(e.from) || !refs.has(e.to)) throw new ValidationError('The file references skills that are missing.');
  const tree = await createSkillTree({ ...d.tree, title: d.tree.title });
  const idMap = new Map<string, string>();
  for (const n of d.nodes) {
    const created = await createSkillNode({
      treeId: tree.id,
      title: n.title,
      description: n.description ?? '',
      position: n.position ?? { x: 0, y: 0 },
      requirements: (n.requirements ?? []).map((r) => ({ ...r, id: uid(), met: false, evidence: '' })),
      resources: (n.resources ?? []).map((r) => ({ ...r, id: uid(), noteId: null })),
    }, { silent: true });
    idMap.set(n.ref, created.id);
  }
  for (const e of d.dependencies) await addSkillDependency(tree.id, idMap.get(e.from)!, idMap.get(e.to)!);
  await recomputeTree(tree.id);
  return tree;
}
