/** Backup, validated restore with preview, selective deletion, CSV export and integrity checks. */
import { db, SCHEMA_VERSION, TABLES, type TableName } from './db';
import { withEventsMuted } from '@/core/events';
import { detectCycles, skillEdges, taskEdges } from '@/core/engines/goal';
import { defaultPreferences } from './defaults';
import type { Task } from './types';

export interface BackupFile {
  format: 'godspeed.backup';
  schemaVersion: number;
  exportedAt: string;
  app: 'GODSPEED OS';
  tables: Partial<Record<TableName, unknown[]>>;
}

const keyOf = (table: TableName) => (table === 'learnedPreferences' ? 'key' : 'id');

type AnyTable = { toArray(): Promise<unknown[]>; count(): Promise<number>; clear(): Promise<void>; bulkPut(rows: unknown[]): Promise<unknown>; get(key: string): Promise<unknown> };
const table = (name: TableName) => (db as unknown as Record<TableName, AnyTable>)[name];

export async function exportBackup(): Promise<BackupFile> {
  const tables: Partial<Record<TableName, unknown[]>> = {};
  await db.transaction('r', TABLES.map((t) => table(t) as never), async () => {
    for (const t of TABLES) tables[t] = await table(t).toArray();
  });
  return { format: 'godspeed.backup', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), app: 'GODSPEED OS', tables };
}

export interface Validation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  counts: Partial<Record<TableName, number>>;
}

export function validateBackup(data: unknown): Validation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const counts: Partial<Record<TableName, number>> = {};
  const d = data as BackupFile;
  if (!d || typeof d !== 'object') return { ok: false, errors: ['The file is not valid JSON data.'], warnings, counts };
  if (d.format !== 'godspeed.backup') errors.push('This is not a GODSPEED OS backup file.');
  if (typeof d.schemaVersion !== 'number') errors.push('Missing schema version.');
  else if (d.schemaVersion > SCHEMA_VERSION) errors.push(`The backup was made by a newer version (schema ${d.schemaVersion}); this app supports up to ${SCHEMA_VERSION}.`);
  if (!d.tables || typeof d.tables !== 'object') errors.push('Missing table data.');
  else {
    for (const [name, rows] of Object.entries(d.tables)) {
      if (!(TABLES as readonly string[]).includes(name)) {
        warnings.push(`Unknown table “${name}” will be ignored.`);
        continue;
      }
      if (!Array.isArray(rows)) {
        errors.push(`Table “${name}” is not a list.`);
        continue;
      }
      const k = keyOf(name as TableName);
      const bad = rows.filter((r) => !r || typeof r !== 'object' || typeof (r as Record<string, unknown>)[k] !== 'string');
      if (bad.length) errors.push(`${bad.length} record(s) in “${name}” have no ${k}.`);
      const ids = new Set(rows.map((r) => (r as Record<string, unknown>)[k]));
      if (ids.size !== rows.length) errors.push(`Table “${name}” contains duplicate ${k}s.`);
      counts[name as TableName] = rows.length;
    }
    const tasks = (d.tables.tasks ?? []) as Task[];
    if (Array.isArray(tasks) && tasks.some((t) => !t.title || !t.status)) errors.push('Some tasks are missing a title or status.');
    for (const t of TABLES) if (!(t in d.tables)) warnings.push(`Table “${t}” is missing and will be empty after a full restore.`);
  }
  return { ok: errors.length === 0, errors, warnings, counts };
}

export interface RestorePreview {
  validation: Validation;
  rows: { table: TableName; current: number; incoming: number; newRecords: number; overlapping: number }[];
}

export async function previewRestore(data: BackupFile): Promise<RestorePreview> {
  const validation = validateBackup(data);
  const rows: RestorePreview['rows'] = [];
  if (validation.ok) {
    for (const t of TABLES) {
      const incoming = (data.tables[t] ?? []) as Record<string, string>[];
      const current = await table(t).count();
      let overlapping = 0;
      for (const r of incoming) if (await table(t).get(r[keyOf(t)])) overlapping++;
      rows.push({ table: t, current, incoming: incoming.length, newRecords: incoming.length - overlapping, overlapping });
    }
  }
  return { validation, rows };
}

/**
 * replace: wipe and load the backup exactly.
 * merge: add records that don't exist; for records that exist, keep whichever has the newer updatedAt.
 */
export async function restoreBackup(data: BackupFile, mode: 'replace' | 'merge'): Promise<{ written: number }> {
  const v = validateBackup(data);
  if (!v.ok) throw new Error(v.errors.join(' '));
  let written = 0;
  await withEventsMuted(() =>
    db.transaction('rw', TABLES.map((t) => table(t) as never), async () => {
      for (const t of TABLES) {
        const rows = (data.tables[t] ?? []) as Record<string, unknown>[];
        if (mode === 'replace') {
          await table(t).clear();
          if (rows.length) await table(t).bulkPut(rows);
          written += rows.length;
        } else {
          const toPut: unknown[] = [];
          for (const r of rows) {
            const cur = (await table(t).get(r[keyOf(t)] as string)) as Record<string, unknown> | undefined;
            if (!cur || (typeof r.updatedAt === 'string' && typeof cur.updatedAt === 'string' && r.updatedAt > cur.updatedAt)) toPut.push(r);
          }
          if (toPut.length) await table(t).bulkPut(toPut);
          written += toPut.length;
        }
      }
      if (!(await db.preferences.get('prefs'))) await db.preferences.put(defaultPreferences());
    }),
  );
  return { written };
}

export const DATA_GROUPS: { id: string; label: string; tables: TableName[] }[] = [
  { id: 'planner', label: 'Tasks, calendar and routines', tables: ['tasks', 'events', 'routines'] },
  { id: 'objectives', label: 'Goals, objectives and milestones', tables: ['goals', 'objectives', 'milestones', 'progressSnapshots'] },
  { id: 'skills', label: 'Skill trees and assessments', tables: ['skillTrees', 'skillNodes', 'skillDependencies', 'skillAssessments'] },
  { id: 'projects', label: 'Projects, features and bugs', tables: ['projects', 'projectItems'] },
  { id: 'academics', label: 'Subjects and academic records', tables: ['subjects', 'academicRecords'] },
  { id: 'athletics', label: 'Athletic sessions, games and recovery', tables: ['athleticSessions', 'gameRecords', 'recoveryCheckins', 'athleticReviews'] },
  { id: 'knowledge', label: 'Notes and resources', tables: ['notes', 'noteLinks'] },
  { id: 'journal', label: 'Journal entries', tables: ['journalEntries'] },
  { id: 'automation', label: 'Automation rules and history', tables: ['automationRules', 'automationExecutions', 'notifications'] },
  { id: 'core', label: 'Recommendations, decisions and feedback', tables: ['recommendations', 'decisionLogs', 'feedback', 'weeklyReviews'] },
  { id: 'learning', label: 'Learned preferences', tables: ['learnedPreferences'] },
  { id: 'activity', label: 'Activity log', tables: ['activityLogs'] },
];

export async function deleteData(groupIds: string[]): Promise<void> {
  const tables = DATA_GROUPS.filter((g) => groupIds.includes(g.id)).flatMap((g) => g.tables);
  await withEventsMuted(() =>
    db.transaction('rw', tables.map((t) => table(t) as never), async () => {
      for (const t of tables) await table(t).clear();
    }),
  );
  await repairIntegrity();
}

export async function deleteEverything(): Promise<void> {
  await withEventsMuted(() =>
    db.transaction('rw', TABLES.map((t) => table(t) as never), async () => {
      for (const t of TABLES) await table(t).clear();
      await db.preferences.put(defaultPreferences());
    }),
  );
}

/* --------------------------------- CSV -------------------------------- */

export function toCSV(rows: Record<string, unknown>[], columns: string[]): string {
  const esc = (v: unknown) => {
    if (v == null) return '';
    const s = Array.isArray(v) ? v.join('; ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => esc(c.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], r))).join(','))].join('\n');
}

export const CSV_EXPORTS: { id: string; label: string; build: () => Promise<string> }[] = [
  { id: 'tasks', label: 'Tasks', build: async () => toCSV((await db.tasks.toArray()) as never, ['id', 'title', 'status', 'kind', 'category', 'importance', 'energy', 'estimateMinutes', 'actualMinutes', 'deadline', 'scheduledStart', 'completedAt', 'tags', 'createdAt']) },
  { id: 'events', label: 'Calendar events', build: async () => toCSV((await db.events.toArray()) as never, ['id', 'title', 'kind', 'start', 'end', 'category', 'location', 'recurrence.freq', 'recurrence.weekdays']) },
  { id: 'academics', label: 'Academic records', build: async () => {
      const subjects = new Map((await db.subjects.toArray()).map((s) => [s.id, s.name]));
      return toCSV((await db.academicRecords.toArray()).map((r) => ({ ...r, subject: subjects.get(r.subjectId) ?? '' })) as never, ['id', 'subject', 'type', 'title', 'gradeCategory', 'dueAt', 'status', 'score', 'maxScore']);
    } },
  { id: 'sessions', label: 'Athletic sessions', build: async () => toCSV((await db.athleticSessions.toArray()) as never, ['id', 'date', 'type', 'title', 'durationMinutes', 'intensity', 'focus', 'coachFeedback', 'reflection']) },
  { id: 'games', label: 'Game records', build: async () => {
      const games = await db.gameRecords.toArray();
      const keys = [...new Set(games.flatMap((g) => Object.keys(g.stats)))];
      return toCSV(games.map((g) => ({ ...g, ...Object.fromEntries(keys.map((k) => [`stat_${k}`, g.stats[k]])) })) as never, ['id', 'date', 'opponent', 'competition', 'teamScore', 'opponentScore', 'minutes', ...keys.map((k) => `stat_${k}`)]);
    } },
  { id: 'recovery', label: 'Recovery check-ins', build: async () => toCSV((await db.recoveryCheckins.toArray()) as never, ['date', 'sleepHours', 'sleepQuality', 'soreness', 'energy', 'pain', 'notes']) },
];

/* ------------------------------ Integrity ------------------------------ */

export interface IntegrityIssue {
  table: TableName;
  id: string;
  problem: string;
}

export async function checkIntegrity(): Promise<IntegrityIssue[]> {
  const issues: IntegrityIssue[] = [];
  const [tasks, goals, objectives, milestones, trees, nodes, deps, assessments, projects, items, subjects, records, notes, links, prefs] = await Promise.all([
    db.tasks.toArray(), db.goals.toArray(), db.objectives.toArray(), db.milestones.toArray(), db.skillTrees.toArray(), db.skillNodes.toArray(), db.skillDependencies.toArray(), db.skillAssessments.toArray(), db.projects.toArray(), db.projectItems.toArray(), db.subjects.toArray(), db.academicRecords.toArray(), db.notes.toArray(), db.noteLinks.toArray(), db.preferences.get('prefs'),
  ]);
  const ids = <T extends { id: string }>(xs: T[]) => new Set(xs.map((x) => x.id));
  const T = ids(tasks), G = ids(goals), O = ids(objectives), M = ids(milestones), TR = ids(trees), N = ids(nodes), P = ids(projects), PI = ids(items), S = ids(subjects), R = ids(records), NO = ids(notes);
  if (!prefs) issues.push({ table: 'preferences', id: 'prefs', problem: 'Preferences record is missing.' });
  for (const t of tasks) {
    for (const d of t.dependsOn) if (!T.has(d)) issues.push({ table: 'tasks', id: t.id, problem: `“${t.title}” depends on a missing task.` });
    if (t.parentId && !T.has(t.parentId)) issues.push({ table: 'tasks', id: t.id, problem: `“${t.title}” has a missing parent task.` });
    const l = t.links;
    const check = (v: string | undefined, set: Set<string>, what: string) => v && !set.has(v) && issues.push({ table: 'tasks', id: t.id, problem: `“${t.title}” links to a missing ${what}.` });
    check(l.goalId, G, 'goal'); check(l.objectiveId, O, 'objective'); check(l.milestoneId, M, 'milestone'); check(l.projectId, P, 'project'); check(l.projectItemId, PI, 'project item'); check(l.subjectId, S, 'subject'); check(l.academicRecordId, R, 'academic record'); check(l.skillNodeId, N, 'skill'); check(l.noteId, NO, 'note');
    if (t.status === 'done' && !t.completedAt) issues.push({ table: 'tasks', id: t.id, problem: `“${t.title}” is done but has no completion time.` });
  }
  for (const o of objectives) if (!G.has(o.goalId)) issues.push({ table: 'objectives', id: o.id, problem: `Objective “${o.title}” belongs to a missing goal.` });
  for (const m of milestones) {
    if (!O.has(m.objectiveId)) issues.push({ table: 'milestones', id: m.id, problem: `Milestone “${m.title}” belongs to a missing objective.` });
    for (const d of m.dependsOn) if (!M.has(d)) issues.push({ table: 'milestones', id: m.id, problem: `Milestone “${m.title}” depends on a missing milestone.` });
  }
  for (const n of nodes) if (!TR.has(n.treeId)) issues.push({ table: 'skillNodes', id: n.id, problem: `Skill “${n.title}” belongs to a missing tree.` });
  for (const d of deps) if (!N.has(d.fromId) || !N.has(d.toId)) issues.push({ table: 'skillDependencies', id: d.id, problem: 'Prerequisite references a missing skill.' });
  for (const a of assessments) if (!N.has(a.nodeId)) issues.push({ table: 'skillAssessments', id: a.id, problem: 'Assessment references a missing skill.' });
  for (const i of items) if (!P.has(i.projectId)) issues.push({ table: 'projectItems', id: i.id, problem: `Item “${i.title}” belongs to a missing project.` });
  for (const r of records) if (!S.has(r.subjectId)) issues.push({ table: 'academicRecords', id: r.id, problem: `“${r.title}” belongs to a missing subject.` });
  for (const l of links) if (!NO.has(l.fromId) || !NO.has(l.toId)) issues.push({ table: 'noteLinks', id: l.id, problem: 'Note link references a missing note.' });
  for (const c of detectCycles([...T], taskEdges(tasks))) issues.push({ table: 'tasks', id: c[0], problem: `Circular task dependency (${c.length - 1} tasks).` });
  for (const c of detectCycles([...N], skillEdges(deps))) issues.push({ table: 'skillDependencies', id: c[0], problem: `Circular skill prerequisites (${c.length - 1} skills).` });
  const msEdges = milestones.flatMap((m) => m.dependsOn.map((d) => ({ from: d, to: m.id })));
  for (const c of detectCycles([...M], msEdges)) issues.push({ table: 'milestones', id: c[0], problem: 'Circular milestone dependency.' });
  const occ = new Set<string>();
  for (const t of tasks) {
    if (!t.routineId || !t.occurrenceDate) continue;
    const k = `${t.routineId}@${t.occurrenceDate}`;
    if (occ.has(k)) issues.push({ table: 'tasks', id: t.id, problem: `Duplicate routine occurrence “${t.title}” on ${t.occurrenceDate}.` });
    occ.add(k);
  }
  return issues;
}

/** Removes dangling references and orphaned child records. Returns the number of fixes. */
export async function repairIntegrity(): Promise<number> {
  const issues = await checkIntegrity();
  if (!issues.length) return 0;
  let fixes = 0;
  await withEventsMuted(() =>
    db.transaction('rw', TABLES.map((t) => table(t) as never), async () => {
      if (!(await db.preferences.get('prefs'))) {
        await db.preferences.put(defaultPreferences());
        fixes++;
      }
      const exists = async (t: TableName, id?: string | null) => !!id && !!(await table(t).get(id));
      for (const t of await db.tasks.toArray()) {
        const patch: Partial<Task> = {};
        const deps: string[] = [];
        for (const d of t.dependsOn) if (await exists('tasks', d)) deps.push(d);
        if (deps.length !== t.dependsOn.length) patch.dependsOn = deps;
        if (t.parentId && !(await exists('tasks', t.parentId))) patch.parentId = null;
        const links = { ...t.links };
        const map: [keyof Task['links'], TableName][] = [['goalId', 'goals'], ['objectiveId', 'objectives'], ['milestoneId', 'milestones'], ['projectId', 'projects'], ['projectItemId', 'projectItems'], ['subjectId', 'subjects'], ['academicRecordId', 'academicRecords'], ['skillNodeId', 'skillNodes'], ['noteId', 'notes']];
        let linkChanged = false;
        for (const [k, tb] of map) if (links[k] && !(await exists(tb, links[k]))) {
          delete links[k];
          linkChanged = true;
        }
        if (linkChanged) patch.links = links;
        if (t.status === 'done' && !t.completedAt) patch.completedAt = t.updatedAt;
        if (Object.keys(patch).length) {
          await db.tasks.update(t.id, patch);
          fixes++;
        }
      }
      for (const o of await db.objectives.toArray()) if (!(await exists('goals', o.goalId))) { await db.objectives.delete(o.id); fixes++; }
      for (const m of await db.milestones.toArray()) {
        if (!(await exists('objectives', m.objectiveId))) { await db.milestones.delete(m.id); fixes++; continue; }
        const deps: string[] = [];
        for (const d of m.dependsOn) if (await exists('milestones', d)) deps.push(d);
        if (deps.length !== m.dependsOn.length) { await db.milestones.update(m.id, { dependsOn: deps }); fixes++; }
      }
      for (const n of await db.skillNodes.toArray()) if (!(await exists('skillTrees', n.treeId))) { await db.skillNodes.delete(n.id); fixes++; }
      for (const d of await db.skillDependencies.toArray()) if (!(await exists('skillNodes', d.fromId)) || !(await exists('skillNodes', d.toId))) { await db.skillDependencies.delete(d.id); fixes++; }
      for (const a of await db.skillAssessments.toArray()) if (!(await exists('skillNodes', a.nodeId))) { await db.skillAssessments.delete(a.id); fixes++; }
      for (const i of await db.projectItems.toArray()) if (!(await exists('projects', i.projectId))) { await db.projectItems.delete(i.id); fixes++; }
      for (const r of await db.academicRecords.toArray()) if (!(await exists('subjects', r.subjectId))) { await db.academicRecords.delete(r.id); fixes++; }
      for (const l of await db.noteLinks.toArray()) if (!(await exists('notes', l.fromId)) || !(await exists('notes', l.toId))) { await db.noteLinks.delete(l.id); fixes++; }
      const seen = new Set<string>();
      for (const t of (await db.tasks.toArray()).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        if (!t.routineId || !t.occurrenceDate) continue;
        const k = `${t.routineId}@${t.occurrenceDate}`;
        if (seen.has(k) && t.status !== 'done') { await db.tasks.delete(t.id); fixes++; }
        seen.add(k);
      }
    }),
  );
  return fixes;
}
