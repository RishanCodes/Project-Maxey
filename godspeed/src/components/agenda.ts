import type { CalendarEvent, Preferences, Task } from '@/db/types';
import { expandEvents, expandProtected } from '@/core/calendar';
import { addDays, startOfDay } from '@/lib/time';

export interface AgendaItem {
  key: string;
  title: string;
  start: Date;
  end: Date;
  kind: 'event' | 'protected' | 'task' | 'deadline';
  sub: string;
  eventId?: string;
  taskId?: string;
  done?: boolean;
  allDay?: boolean;
  category?: string;
}

/** Everything happening on a range of days: events, protected time and scheduled task blocks. */
export function agendaFor(from: Date, days: number, events: CalendarEvent[], prefs: Preferences, tasks: Task[], opts: { includeProtected?: boolean } = {}): AgendaItem[] {
  const a = startOfDay(from);
  const b = addDays(a, days);
  const out: AgendaItem[] = [];
  for (const o of expandEvents(events, a, b))
    out.push({ key: o.key, title: o.title, start: o.start, end: o.end, kind: 'event', sub: o.kind === 'block' ? 'Time block' : o.kind, eventId: o.eventId ?? undefined, allDay: o.allDay, category: o.category });
  if (opts.includeProtected !== false)
    for (const o of expandProtected(prefs.protectedTime, a, b)) out.push({ key: o.key, title: o.title, start: o.start, end: o.end, kind: 'protected', sub: `Protected · ${o.protectedKind}` });
  for (const t of tasks) {
    if (t.status === 'cancelled') continue;
    const blocks = t.scheduledBlocks.length ? t.scheduledBlocks : t.scheduledStart ? [{ start: t.scheduledStart, end: t.scheduledEnd ?? t.scheduledStart }] : [];
    blocks.forEach((blk, i) => {
      const s = new Date(blk.start);
      const e = new Date(blk.end);
      if (e > a && s < b) out.push({ key: `${t.id}-${i}`, title: t.title, start: s, end: e, kind: 'task', sub: blocks.length > 1 ? `Part ${i + 1} of ${blocks.length}` : t.category, taskId: t.id, done: t.status === 'done', category: t.category });
    });
  }
  return out.sort((x, y) => x.start.getTime() - y.start.getTime());
}
