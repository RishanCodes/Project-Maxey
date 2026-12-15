/** Repositories for Projects, Academics, Athletics, Knowledge and Journal. */
import { db } from '../db';
import type {
  AcademicRecord,
  AthleticReview,
  AthleticSession,
  GameRecord,
  JournalEntry,
  Note,
  Project,
  ProjectItem,
  RecoveryCheckin,
  Subject,
} from '../types';
import { emit } from '@/core/events';
import { findCycle } from '@/core/engines/goal';
import { uid } from '@/lib/id';
import { localDate } from '@/lib/time';
import { logActivity, requireText, stamp, ValidationError, type WriteOptions } from './base';
import { syncMilestones } from './objectives';
import { addPracticeMinutes } from './skills';

/* ============================== Projects ============================== */

export async function createProject(input: Partial<Project> & { title: string }, opts: WriteOptions = {}): Promise<Project> {
  const now = opts.now ?? new Date();
  const p = stamp<Omit<Project, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      title: requireText(input.title, 'Title'),
      description: input.description ?? '',
      status: input.status ?? 'active',
      category: input.category ?? 'Projects',
      color: input.color ?? '#69AAFF',
      deadline: input.deadline ?? null,
      phases: input.phases ?? [],
      dependsOn: input.dependsOn ?? [],
      goalId: input.goalId ?? null,
      lastActivityAt: now.toISOString(),
    },
    now,
  ) as Project;
  await db.projects.add(p);
  if (!opts.silent) await logActivity('projects', 'project.created', `Created project “${p.title}”`, { type: 'project', id: p.id }, now);
  return p;
}

export async function updateProject(id: string, patch: Partial<Project>): Promise<void> {
  if (patch.title !== undefined) patch.title = requireText(patch.title, 'Title');
  if (patch.dependsOn) {
    const all = await db.projects.toArray();
    const edges = all.filter((p) => p.id !== id).flatMap((p) => p.dependsOn.map((d) => ({ from: d, to: p.id })));
    for (const d of patch.dependsOn) {
      if (findCycle(edges, { from: d, to: id })) throw new ValidationError('That project dependency would create a loop.');
      edges.push({ from: d, to: id });
    }
  }
  const iso = new Date().toISOString();
  await db.projects.update(id, { ...patch, updatedAt: iso, lastActivityAt: iso });
  await logActivity('projects', 'project.updated', `Updated project “${patch.title ?? (await db.projects.get(id))?.title}”`, { type: 'project', id });
  await emit('project.updated', { type: 'project', id });
}

export async function deleteProject(id: string): Promise<void> {
  const p = await db.projects.get(id);
  await db.transaction('rw', [db.projects, db.projectItems, db.tasks, db.goals], async () => {
    await db.projectItems.where('projectId').equals(id).delete();
    // Project tasks are planner tasks; unlink rather than silently deleting user work.
    for (const t of await db.tasks.toArray()) {
      if (t.links.projectId === id) {
        const links = { ...t.links };
        delete links.projectId;
        delete links.projectItemId;
        await db.tasks.update(t.id, { links });
      }
    }
    for (const g of await db.goals.toArray()) if (g.linkedProjectIds.includes(id)) await db.goals.update(g.id, { linkedProjectIds: g.linkedProjectIds.filter((x) => x !== id) });
    for (const other of await db.projects.toArray()) if (other.dependsOn.includes(id)) await db.projects.update(other.id, { dependsOn: other.dependsOn.filter((x) => x !== id) });
    await db.projects.delete(id);
  });
  await logActivity('projects', 'project.deleted', `Deleted project “${p?.title ?? ''}” (its tasks were kept and unlinked)`);
}

export async function createProjectItem(input: Partial<ProjectItem> & { projectId: string; title: string; type: ProjectItem['type'] }): Promise<ProjectItem> {
  const it = stamp<Omit<ProjectItem, 'id' | 'createdAt' | 'updatedAt'>>({
    projectId: input.projectId,
    type: input.type,
    title: requireText(input.title, 'Title'),
    description: input.description ?? '',
    status: input.status ?? 'open',
    priority: input.priority ?? 3,
    severity: input.severity ?? (input.type === 'bug' ? 'medium' : null),
    phaseId: input.phaseId ?? null,
    dependsOn: input.dependsOn ?? [],
    completedAt: null,
  }) as ProjectItem;
  await db.projectItems.add(it);
  await db.projects.update(it.projectId, { lastActivityAt: it.createdAt });
  await logActivity('projects', `${it.type}.created`, `Added ${it.type} “${it.title}”`, { type: 'projectItem', id: it.id });
  return it;
}

export async function updateProjectItem(id: string, patch: Partial<ProjectItem>): Promise<void> {
  const cur = await db.projectItems.get(id);
  if (!cur) throw new ValidationError('Item not found.');
  if (patch.dependsOn) {
    const all = await db.projectItems.where('projectId').equals(cur.projectId).toArray();
    const edges = all.filter((p) => p.id !== id).flatMap((p) => p.dependsOn.map((d) => ({ from: d, to: p.id })));
    for (const d of patch.dependsOn) if (findCycle(edges, { from: d, to: id })) throw new ValidationError('That dependency would create a loop.');
  }
  const iso = new Date().toISOString();
  const extra: Partial<ProjectItem> = {};
  if (patch.status === 'done' && cur.status !== 'done') extra.completedAt = iso;
  if (patch.status && patch.status !== 'done') extra.completedAt = null;
  await db.projectItems.update(id, { ...patch, ...extra, updatedAt: iso });
  await db.projects.update(cur.projectId, { lastActivityAt: iso });
  if (patch.status && patch.status !== cur.status) await logActivity('projects', 'item.status', `${cur.type} “${cur.title}”: ${cur.status} → ${patch.status}`, { type: 'projectItem', id });
}

export async function deleteProjectItem(id: string): Promise<void> {
  await db.transaction('rw', db.projectItems, db.tasks, async () => {
    await db.projectItems.delete(id);
    for (const t of await db.tasks.toArray()) {
      if (t.links.projectItemId === id) {
        const links = { ...t.links };
        delete links.projectItemId;
        await db.tasks.update(t.id, { links });
      }
    }
  });
}

/* ============================= Academics ============================== */

export async function createSubject(input: Partial<Subject> & { name: string }): Promise<Subject> {
  const s = stamp<Omit<Subject, 'id' | 'createdAt' | 'updatedAt'>>({
    name: requireText(input.name, 'Name'),
    code: input.code ?? '',
    color: input.color ?? '#69AAFF',
    teacher: input.teacher ?? '',
    weights: input.weights ?? [],
    targetPercent: input.targetPercent ?? null,
    active: input.active ?? true,
    goalId: input.goalId ?? null,
  }) as Subject;
  validateWeights(s.weights);
  await db.subjects.add(s);
  await logActivity('academics', 'subject.created', `Added subject “${s.name}”`, { type: 'subject', id: s.id });
  return s;
}

function validateWeights(weights: Subject['weights']) {
  for (const w of weights) {
    if (!w.category.trim()) throw new ValidationError('Every grading category needs a name.');
    if (!(w.weight >= 0)) throw new ValidationError('Weights must be zero or more.');
  }
  const total = weights.reduce((a, b) => a + b.weight, 0);
  if (weights.length && Math.abs(total - 100) > 0.01) throw new ValidationError(`Grading weights must add up to 100% (currently ${total}%).`);
}

export async function updateSubject(id: string, patch: Partial<Subject>): Promise<void> {
  if (patch.name !== undefined) patch.name = requireText(patch.name, 'Name');
  if (patch.weights) validateWeights(patch.weights);
  await db.subjects.update(id, { ...patch, updatedAt: new Date().toISOString() });
  await emit('academic.updated', { type: 'subject', id });
}

export async function deleteSubject(id: string): Promise<void> {
  const s = await db.subjects.get(id);
  await db.transaction('rw', [db.subjects, db.academicRecords, db.tasks, db.notes], async () => {
    const recs = await db.academicRecords.where('subjectId').equals(id).toArray();
    const recIds = recs.map((r) => r.id);
    await db.academicRecords.bulkDelete(recIds);
    for (const t of await db.tasks.toArray()) {
      if (t.links.subjectId === id || (t.links.academicRecordId && recIds.includes(t.links.academicRecordId))) {
        const links = { ...t.links };
        delete links.subjectId;
        delete links.academicRecordId;
        await db.tasks.update(t.id, { links });
      }
    }
    for (const n of await db.notes.toArray()) {
      if (n.refs.some((r) => r.id === id || recIds.includes(r.id))) await db.notes.update(n.id, { refs: n.refs.filter((r) => r.id !== id && !recIds.includes(r.id)) });
    }
    await db.subjects.delete(id);
  });
  await logActivity('academics', 'subject.deleted', `Deleted subject “${s?.name ?? ''}”`);
}

export async function createAcademicRecord(input: Partial<AcademicRecord> & { subjectId: string; title: string; type: AcademicRecord['type'] }, opts: WriteOptions = {}): Promise<AcademicRecord> {
  const subject = await db.subjects.get(input.subjectId);
  if (!subject) throw new ValidationError('Subject not found.');
  const r = stamp<Omit<AcademicRecord, 'id' | 'createdAt' | 'updatedAt'>>({
    subjectId: input.subjectId,
    type: input.type,
    title: requireText(input.title, 'Title'),
    gradeCategory: input.gradeCategory ?? subject.weights[0]?.category ?? '',
    dueAt: input.dueAt ?? null,
    status: input.status ?? 'upcoming',
    score: input.score ?? null,
    maxScore: input.maxScore ?? null,
    estimateMinutes: input.estimateMinutes ?? null,
    difficulty: input.difficulty ?? 3,
    notes: input.notes ?? '',
  }, opts.now) as AcademicRecord;
  validateScore(r);
  await db.academicRecords.add(r);
  await logActivity('academics', `${r.type}.created`, `Added ${r.type} “${r.title}” (${subject.name})`, { type: 'academicRecord', id: r.id }, opts.now);
  await emit('academic.updated', { type: 'academicRecord', id: r.id }, { change: 'created', dueAt: r.dueAt }, opts.depth ?? 0);
  if (r.dueAt) await emit('calendar.updated', { type: 'academicRecord', id: r.id }, { change: 'deadline', kind: r.type }, opts.depth ?? 0);
  return r;
}

function validateScore(r: Pick<AcademicRecord, 'score' | 'maxScore'>) {
  if (r.score != null && (r.maxScore == null || r.maxScore <= 0)) throw new ValidationError('Enter the maximum score as well.');
  if (r.score != null && r.score < 0) throw new ValidationError('Score cannot be negative.');
}

export async function updateAcademicRecord(id: string, patch: Partial<AcademicRecord>, opts: WriteOptions = {}): Promise<void> {
  const cur = await db.academicRecords.get(id);
  if (!cur) throw new ValidationError('Record not found.');
  const next = { ...cur, ...patch };
  if (patch.title !== undefined) next.title = requireText(patch.title, 'Title');
  validateScore(next);
  if (patch.score != null && next.status !== 'graded') next.status = 'graded';
  await db.academicRecords.put({ ...next, updatedAt: new Date().toISOString() });
  await logActivity('academics', 'record.updated', `Updated ${cur.type} “${next.title}”${patch.score != null ? ` — ${next.score}/${next.maxScore}` : ''}`, { type: 'academicRecord', id }, opts.now);
  await emit('academic.updated', { type: 'academicRecord', id }, { change: 'updated', dueChanged: 'dueAt' in patch }, opts.depth ?? 0);
  if ('dueAt' in patch) await emit('calendar.updated', { type: 'academicRecord', id }, { change: 'deadline' }, opts.depth ?? 0);
  // Study tasks inherit the record's deadline so urgency follows it.
  if ('dueAt' in patch) {
    const tasks = await db.tasks.where('links.academicRecordId').equals(id).toArray();
    for (const t of tasks) if (t.status !== 'done') await db.tasks.update(t.id, { deadline: next.dueAt, updatedAt: new Date().toISOString() });
  }
  await syncMilestones(opts);
}

export async function deleteAcademicRecord(id: string): Promise<void> {
  await db.transaction('rw', db.academicRecords, db.tasks, async () => {
    await db.academicRecords.delete(id);
    for (const t of await db.tasks.where('links.academicRecordId').equals(id).toArray()) {
      const links = { ...t.links };
      delete links.academicRecordId;
      await db.tasks.update(t.id, { links });
    }
  });
  await syncMilestones();
}

/* ============================= Athletics ============================== */

export async function logAthleticSession(input: Partial<AthleticSession> & { type: AthleticSession['type']; durationMinutes: number }, opts: WriteOptions = {}): Promise<AthleticSession> {
  if (!(input.durationMinutes > 0)) throw new ValidationError('Duration must be more than 0 minutes.');
  const intensity = input.intensity ?? 5;
  if (!(intensity >= 1 && intensity <= 10)) throw new ValidationError('Intensity (RPE) must be between 1 and 10.');
  const s = stamp<Omit<AthleticSession, 'id' | 'createdAt' | 'updatedAt'>>({
    date: input.date ?? localDate(opts.now ?? new Date()),
    type: input.type,
    title: input.title?.trim() || input.type[0].toUpperCase() + input.type.slice(1),
    durationMinutes: Math.round(input.durationMinutes),
    intensity,
    focus: input.focus ?? [],
    skillNodeIds: input.skillNodeIds ?? [],
    drills: input.drills ?? [],
    coachFeedback: input.coachFeedback ?? '',
    reflection: input.reflection ?? '',
    teamCommitment: input.teamCommitment ?? input.type === 'practice',
  }, opts.now) as AthleticSession;
  await db.athleticSessions.add(s);
  // Practice time on linked skills counts toward practice requirements (not mastery by itself).
  for (const nodeId of s.skillNodeIds) await addPracticeMinutes(nodeId, s.durationMinutes / Math.max(1, s.skillNodeIds.length));
  await logActivity('athletics', 'session.logged', `Logged ${s.type}: ${s.title} (${s.durationMinutes} min, RPE ${s.intensity})`, { type: 'athleticSession', id: s.id }, opts.now);
  await emit('athletic.logged', { type: 'athleticSession', id: s.id }, { kind: 'session', minutes: s.durationMinutes }, opts.depth ?? 0);
  return s;
}

export async function updateAthleticSession(id: string, patch: Partial<AthleticSession>): Promise<void> {
  await db.athleticSessions.update(id, { ...patch, updatedAt: new Date().toISOString() });
}

export async function deleteAthleticSession(id: string): Promise<void> {
  await db.athleticSessions.delete(id);
}

export async function logGame(input: Partial<GameRecord> & { opponent: string }, opts: WriteOptions = {}): Promise<GameRecord> {
  for (const [k, v] of Object.entries(input.stats ?? {})) if (!(v >= 0)) throw new ValidationError(`Stat “${k}” must be zero or more.`);
  const g = stamp<Omit<GameRecord, 'id' | 'createdAt' | 'updatedAt'>>({
    date: input.date ?? localDate(opts.now ?? new Date()),
    opponent: requireText(input.opponent, 'Opponent'),
    competition: input.competition ?? '',
    home: input.home ?? true,
    teamScore: input.teamScore ?? null,
    opponentScore: input.opponentScore ?? null,
    minutes: input.minutes ?? null,
    stats: input.stats ?? {},
    coachFeedback: input.coachFeedback ?? '',
    reflection: input.reflection ?? '',
  }, opts.now) as GameRecord;
  await db.gameRecords.add(g);
  await logActivity('athletics', 'game.logged', `Logged game vs ${g.opponent}`, { type: 'gameRecord', id: g.id }, opts.now);
  await emit('athletic.logged', { type: 'gameRecord', id: g.id }, { kind: 'game' }, opts.depth ?? 0);
  return g;
}

export async function updateGame(id: string, patch: Partial<GameRecord>): Promise<void> {
  await db.gameRecords.update(id, { ...patch, updatedAt: new Date().toISOString() });
}

export async function deleteGame(id: string): Promise<void> {
  await db.gameRecords.delete(id);
}

/** One recovery check-in per day; saving again updates that day's record. */
export async function saveRecoveryCheckin(input: Partial<RecoveryCheckin> & { date?: string }): Promise<RecoveryCheckin> {
  const date = input.date ?? localDate();
  const existing = await db.recoveryCheckins.where('date').equals(date).first();
  if (input.sleepHours != null && !(input.sleepHours >= 0 && input.sleepHours <= 24)) throw new ValidationError('Sleep must be between 0 and 24 hours.');
  const base = existing ?? (stamp({}) as RecoveryCheckin);
  const rec: RecoveryCheckin = {
    ...base,
    date,
    sleepHours: input.sleepHours ?? existing?.sleepHours ?? null,
    sleepQuality: input.sleepQuality ?? existing?.sleepQuality ?? null,
    soreness: input.soreness ?? existing?.soreness ?? null,
    energy: input.energy ?? existing?.energy ?? null,
    pain: input.pain ?? existing?.pain ?? false,
    painNotes: input.painNotes ?? existing?.painNotes ?? '',
    notes: input.notes ?? existing?.notes ?? '',
    updatedAt: new Date().toISOString(),
  };
  await db.recoveryCheckins.put(rec);
  await logActivity('athletics', 'recovery.checkin', `Recovery check-in for ${date}`, { type: 'recoveryCheckin', id: rec.id });
  return rec;
}

export async function saveAthleticReview(input: Omit<AthleticReview, 'id' | 'createdAt' | 'updatedAt'>): Promise<void> {
  const existing = await db.athleticReviews.where('weekStart').equals(input.weekStart).first();
  const base = existing ?? (stamp({}) as AthleticReview);
  await db.athleticReviews.put({ ...base, ...input, updatedAt: new Date().toISOString() });
  await logActivity('athletics', 'review.saved', `Saved weekly development review (${input.weekStart})`);
}

/* ============================= Knowledge ============================== */

/** Extracts [[Wiki Link]] titles from markdown. */
export function parseWikiLinks(body: string): string[] {
  return [...new Set([...body.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim()).filter(Boolean))];
}

async function rebuildNoteLinks(note: Note) {
  await db.noteLinks.where('fromId').equals(note.id).delete();
  const titles = parseWikiLinks(note.body).map((t) => t.toLowerCase());
  if (!titles.length) return;
  const all = await db.notes.toArray();
  const iso = new Date().toISOString();
  for (const target of all) {
    if (target.id !== note.id && titles.includes(target.title.toLowerCase())) await db.noteLinks.add({ id: uid(), fromId: note.id, toId: target.id, createdAt: iso });
  }
}

/** After a rename/create, notes that already mention [[Title]] start linking to it. */
async function relinkIncoming(note: Note) {
  const title = note.title.toLowerCase();
  const all = await db.notes.toArray();
  for (const other of all) {
    if (other.id === note.id) continue;
    if (parseWikiLinks(other.body).some((t) => t.toLowerCase() === title)) await rebuildNoteLinks(other);
  }
}

export async function createNote(input: Partial<Note> & { title: string }): Promise<Note> {
  const n = stamp<Omit<Note, 'id' | 'createdAt' | 'updatedAt'>>({
    title: requireText(input.title, 'Title'),
    body: input.body ?? '',
    type: input.type ?? 'note',
    folder: input.folder ?? '',
    tags: input.tags ?? [],
    pinned: input.pinned ?? false,
    url: input.url ?? '',
    refs: input.refs ?? [],
    archived: false,
  }) as Note;
  await db.transaction('rw', db.notes, db.noteLinks, async () => {
    await db.notes.add(n);
    await rebuildNoteLinks(n);
    await relinkIncoming(n);
  });
  await logActivity('knowledge', `${n.type}.created`, `Created ${n.type} “${n.title}”`, { type: 'note', id: n.id });
  return n;
}

export async function updateNote(id: string, patch: Partial<Note>): Promise<Note> {
  const cur = await db.notes.get(id);
  if (!cur) throw new ValidationError('Note not found.');
  const next: Note = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  if (patch.title !== undefined) next.title = requireText(patch.title, 'Title');
  await db.transaction('rw', db.notes, db.noteLinks, async () => {
    await db.notes.put(next);
    if ('body' in patch || 'title' in patch) await rebuildNoteLinks(next);
    if ('title' in patch && patch.title !== cur.title) await relinkIncoming(next);
  });
  return next;
}

export async function deleteNote(id: string): Promise<void> {
  const n = await db.notes.get(id);
  await db.transaction('rw', [db.notes, db.noteLinks, db.tasks, db.skillNodes], async () => {
    await db.notes.delete(id);
    await db.noteLinks.where('fromId').equals(id).delete();
    await db.noteLinks.where('toId').equals(id).delete();
    for (const t of await db.tasks.toArray()) {
      if (t.links.noteId === id) {
        const links = { ...t.links };
        delete links.noteId;
        await db.tasks.update(t.id, { links });
      }
    }
    for (const s of await db.skillNodes.toArray()) {
      if (s.resources.some((r) => r.noteId === id)) await db.skillNodes.update(s.id, { resources: s.resources.map((r) => (r.noteId === id ? { ...r, noteId: null } : r)) });
    }
  });
  await logActivity('knowledge', 'note.deleted', `Deleted “${n?.title ?? ''}”`);
}

/* ============================== Journal =============================== */

export async function saveJournalEntry(input: Partial<JournalEntry> & { date: string; type: JournalEntry['type'] }): Promise<JournalEntry> {
  const existing = input.id ? await db.journalEntries.get(input.id) : undefined;
  const base = existing ?? (stamp({}) as JournalEntry);
  const entry: JournalEntry = {
    ...base,
    date: input.date,
    type: input.type,
    title: input.title ?? existing?.title ?? '',
    body: input.body ?? existing?.body ?? '',
    prompts: input.prompts ?? existing?.prompts ?? [],
    tags: input.tags ?? existing?.tags ?? [],
    refs: input.refs ?? existing?.refs ?? [],
    updatedAt: new Date().toISOString(),
  };
  const hasContent = entry.title.trim() || entry.body.trim() || entry.prompts.some((p) => p.answer.trim());
  if (!hasContent) throw new ValidationError('Write something before saving.');
  await db.journalEntries.put(entry);
  // Journal content stays private: the activity log records only that an entry was saved.
  await logActivity('journal', existing ? 'entry.updated' : 'entry.created', `${existing ? 'Updated' : 'Wrote'} a ${entry.type} journal entry`, { type: 'journalEntry', id: entry.id });
  return entry;
}

export async function deleteJournalEntry(id: string): Promise<void> {
  await db.journalEntries.delete(id);
}
