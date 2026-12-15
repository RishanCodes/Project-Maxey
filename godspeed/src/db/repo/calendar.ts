import { db } from '../db';
import type { CalendarEvent, Routine } from '../types';
import { emit } from '@/core/events';
import { routineDates } from '@/core/calendar';
import { atTime, localDate } from '@/lib/time';
import { logActivity, requireText, stamp, ValidationError, type WriteOptions } from './base';
import { newTask } from './tasks';

export type EventInput = Partial<Omit<CalendarEvent, 'id' | 'createdAt' | 'updatedAt'>> & { title: string; start: string; end: string };

function validateRange(start: string, end: string) {
  const s = new Date(start).getTime();
  const e = new Date(end).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) throw new ValidationError('Start and end must be valid times.');
  if (e <= s) throw new ValidationError('End must be after start.');
}

export async function createEvent(input: EventInput, opts: WriteOptions = {}): Promise<CalendarEvent> {
  validateRange(input.start, input.end);
  const e = stamp<Omit<CalendarEvent, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      title: requireText(input.title, 'Title'),
      kind: input.kind ?? 'fixed',
      start: input.start,
      end: input.end,
      allDay: input.allDay ?? false,
      category: input.category ?? 'Personal',
      location: input.location ?? '',
      notes: input.notes ?? '',
      recurrence: input.recurrence ?? null,
      exceptions: input.exceptions ?? [],
      protectedKind: input.protectedKind ?? null,
      flexible: input.flexible ?? input.kind === 'block',
      links: input.links ?? {},
    },
    opts.now,
  ) as CalendarEvent;
  await db.events.add(e);
  if (!opts.silent) await logActivity('planner', 'event.created', `Added “${e.title}” to the calendar`, { type: 'event', id: e.id }, opts.now);
  await emit('calendar.updated', { type: 'event', id: e.id }, { change: 'created', kind: e.kind }, opts.depth ?? 0);
  return e;
}

export async function updateEvent(id: string, patch: Partial<CalendarEvent>, opts: WriteOptions = {}): Promise<void> {
  const cur = await db.events.get(id);
  if (!cur) throw new ValidationError('Event not found.');
  const next = { ...cur, ...patch };
  if (patch.title !== undefined) next.title = requireText(patch.title, 'Title');
  validateRange(next.start, next.end);
  await db.events.put({ ...next, updatedAt: new Date().toISOString() });
  if (!opts.silent) await logActivity('planner', 'event.updated', `Updated “${next.title}”`, { type: 'event', id }, opts.now);
  await emit('calendar.updated', { type: 'event', id }, { change: 'updated', kind: next.kind }, opts.depth ?? 0);
}

export async function deleteEvent(id: string, opts: WriteOptions = {}): Promise<void> {
  const cur = await db.events.get(id);
  await db.events.delete(id);
  if (cur && !opts.silent) await logActivity('planner', 'event.deleted', `Removed “${cur.title}” from the calendar`, null, opts.now);
  await emit('calendar.updated', null, { change: 'deleted' }, opts.depth ?? 0);
}

/** Skip one occurrence of a recurring event. */
export async function skipOccurrence(id: string, date: string): Promise<void> {
  const cur = await db.events.get(id);
  if (!cur) return;
  await updateEvent(id, { exceptions: [...new Set([...cur.exceptions, date])] });
}

/* ----------------------------- Routines ---------------------------- */

export async function createRoutine(input: Partial<Routine> & { title: string }, opts: WriteOptions = {}): Promise<Routine> {
  if (!input.durationMinutes || input.durationMinutes <= 0) throw new ValidationError('Duration must be more than 0 minutes.');
  const r = stamp<Omit<Routine, 'id' | 'createdAt' | 'updatedAt'>>(
    {
      title: requireText(input.title, 'Title'),
      category: input.category ?? 'Personal',
      recurrence: input.recurrence ?? { freq: 'daily', interval: 1, weekdays: [], until: null },
      preferredTime: input.preferredTime ?? null,
      durationMinutes: input.durationMinutes,
      energy: input.energy ?? 'medium',
      importance: input.importance ?? 3,
      active: input.active ?? true,
      links: input.links ?? {},
      startDate: input.startDate ?? localDate(opts.now ?? new Date()),
    },
    opts.now,
  ) as Routine;
  await db.routines.add(r);
  if (!opts.silent) await logActivity('planner', 'routine.created', `Created routine “${r.title}”`, null, opts.now);
  await materializeRoutines(opts.now ?? new Date(), 7);
  return r;
}

export async function updateRoutine(id: string, patch: Partial<Routine>): Promise<void> {
  await db.routines.update(id, { ...patch, updatedAt: new Date().toISOString() });
  // Remove future, untouched occurrences so they are regenerated with the new settings.
  const today = localDate();
  const future = await db.tasks.where('routineId').equals(id).filter((t) => (t.occurrenceDate ?? '') >= today && t.status !== 'done' && t.timeLogs.length === 0).toArray();
  await db.tasks.bulkDelete(future.map((t) => t.id));
  await materializeRoutines(new Date(), 7);
}

export async function deleteRoutine(id: string): Promise<void> {
  const today = localDate();
  await db.transaction('rw', db.routines, db.tasks, async () => {
    await db.routines.delete(id);
    const future = await db.tasks.where('routineId').equals(id).filter((t) => (t.occurrenceDate ?? '') >= today && t.status !== 'done').toArray();
    await db.tasks.bulkDelete(future.map((t) => t.id));
  });
}

/**
 * Creates task occurrences for active routines over the next `days` days. Idempotent:
 * an occurrence is keyed by [routineId+occurrenceDate] and never created twice.
 */
export async function materializeRoutines(now = new Date(), days = 7): Promise<number> {
  const all = (await db.routines.toArray()).filter((r) => r.active);
  const to = new Date(now);
  to.setDate(to.getDate() + days - 1);
  let created = 0;
  await db.transaction('rw', db.tasks, async () => {
    for (const r of all) {
      for (const date of routineDates(r, now, to)) {
        const exists = await db.tasks.where('[routineId+occurrenceDate]').equals([r.id, date]).count();
        if (exists) continue;
        const preferred = r.preferredTime ? atTime(date, r.preferredTime) : null;
        const t = newTask({
          title: r.title,
          kind: 'routine',
          category: r.category,
          energy: r.energy,
          importance: r.importance,
          estimateMinutes: r.durationMinutes,
          routineId: r.id,
          occurrenceDate: date,
          availableFrom: atTime(date, '00:00').toISOString(),
          deadline: atTime(date, '23:59').toISOString(),
          scheduledStart: preferred ? preferred.toISOString() : null,
          scheduledEnd: preferred ? new Date(preferred.getTime() + r.durationMinutes * 60000).toISOString() : null,
          splittable: false,
          links: r.links,
          status: 'todo',
        });
        await db.tasks.add(t);
        created++;
      }
    }
  });
  return created;
}
