/** Pure calendar expansion: recurring events, protected time and routine occurrences. */
import type { CalendarEvent, EventKind, ProtectedKind, ProtectedTimeRule, Recurrence, Routine } from '@/db/types';
import { addDays, atTime, calendarDaysBetween, localDate, parseLocalDate, startOfDay, startOfWeek } from '@/lib/time';

export interface Occurrence {
  key: string; // eventId@date
  eventId: string | null;
  title: string;
  kind: EventKind;
  start: Date;
  end: Date;
  allDay: boolean;
  flexible: boolean;
  protectedKind: ProtectedKind | null;
  category: string;
  source: 'event' | 'protected' | 'task';
  taskId?: string;
}

/** Does a recurrence produce an occurrence on `day` (local), given its anchor day? */
export function recursOn(rec: Recurrence, anchor: Date, day: Date): boolean {
  const a = startOfDay(anchor);
  const d = startOfDay(day);
  if (d < a) return false;
  if (rec.until && localDate(d) > rec.until) return false;
  const interval = Math.max(1, rec.interval || 1);
  if (rec.freq === 'daily') return calendarDaysBetween(a, d) % interval === 0;
  const weekdays = rec.weekdays.length ? rec.weekdays : [a.getDay()];
  if (!weekdays.includes(d.getDay())) return false;
  const weeks = Math.round(calendarDaysBetween(startOfWeek(a), startOfWeek(d)) / 7);
  return weeks % interval === 0;
}

/** Expand events (including recurrences) overlapping [from, to). */
export function expandEvents(events: CalendarEvent[], from: Date, to: Date): Occurrence[] {
  const out: Occurrence[] = [];
  for (const e of events) {
    const s = new Date(e.start);
    const en = new Date(e.end);
    const dur = Math.max(0, en.getTime() - s.getTime());
    if (!e.recurrence) {
      if (en > from && s < to) out.push(toOcc(e, s, en));
      continue;
    }
    for (let d = startOfDay(addDays(from, -1)); d < to; d = addDays(d, 1)) {
      if (!recursOn(e.recurrence, s, d)) continue;
      const date = localDate(d);
      if (e.exceptions.includes(date)) continue;
      const os = new Date(d);
      os.setHours(s.getHours(), s.getMinutes(), 0, 0);
      const oe = new Date(os.getTime() + dur);
      if (oe > from && os < to) out.push(toOcc(e, os, oe));
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

function toOcc(e: CalendarEvent, start: Date, end: Date): Occurrence {
  return {
    key: `${e.id}@${localDate(start)}`,
    eventId: e.id,
    title: e.title,
    kind: e.kind,
    start,
    end,
    allDay: e.allDay,
    flexible: e.flexible,
    protectedKind: e.protectedKind,
    category: e.category,
    source: 'event',
  };
}

/** Expand protected-time rules into concrete intervals overlapping [from, to). Handles overnight rules. */
export function expandProtected(rules: ProtectedTimeRule[], from: Date, to: Date): Occurrence[] {
  const out: Occurrence[] = [];
  for (const r of rules) {
    if (!r.enabled) continue;
    for (let d = startOfDay(addDays(from, -1)); d < to; d = addDays(d, 1)) {
      if (!r.weekdays.includes(d.getDay())) continue;
      const s = atTime(d, r.start);
      let e = atTime(d, r.end);
      if (e <= s) e = addDays(e, 1);
      if (e > from && s < to)
        out.push({
          key: `${r.id}@${localDate(d)}`,
          eventId: null,
          title: r.label,
          kind: 'protected',
          start: s,
          end: e,
          allDay: false,
          flexible: false,
          protectedKind: r.kind,
          category: 'Protected',
          source: 'protected',
        });
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Local dates in [from, to] on which a routine occurs. */
export function routineDates(r: Routine, from: Date, to: Date): string[] {
  const anchor = parseLocalDate(r.startDate);
  const out: string[] = [];
  for (let d = startOfDay(from); d <= to; d = addDays(d, 1)) if (recursOn(r.recurrence, anchor, d)) out.push(localDate(d));
  return out;
}

export interface Conflict {
  a: Occurrence;
  b: Occurrence;
  overlapMinutes: number;
  severity: 'hard' | 'soft';
  description: string;
}

/**
 * Overlaps between occurrences. Two fixed commitments overlapping is a hard conflict;
 * anything overlapping protected time or flexible/scheduled items is soft.
 */
export function findConflicts(occs: Occurrence[]): Conflict[] {
  const items = occs.filter((o) => !o.allDay).sort((a, b) => a.start.getTime() - b.start.getTime());
  const out: Conflict[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (b.start >= a.end) break;
      if (a.source === 'protected' && b.source === 'protected') continue;
      const overlap = Math.round((Math.min(a.end.getTime(), b.end.getTime()) - b.start.getTime()) / 60000);
      if (overlap <= 0) continue;
      const hard = !a.flexible && !b.flexible && a.source === 'event' && b.source === 'event';
      out.push({
        a,
        b,
        overlapMinutes: overlap,
        severity: hard ? 'hard' : 'soft',
        description: `“${a.title}” and “${b.title}” overlap by ${overlap} min on ${a.start.toLocaleDateString()}.`,
      });
    }
  }
  return out;
}
