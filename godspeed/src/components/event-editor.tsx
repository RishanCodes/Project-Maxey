import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { CalendarEvent, EventKind, ProtectedKind, Recurrence } from '@/db/types';
import { createEvent, deleteEvent, updateEvent, skipOccurrence } from '@/db/repo';
import { act } from '@/app/store';
import { Button, Chip, Dialog, Field, Input, Select, Switch, Textarea } from './ui';
import { confirmAction } from './confirm';
import { isoFromLocalInput, toLocalInput, WEEKDAY_SHORT, localDate } from '@/lib/time';

export const EVENT_KINDS: { value: EventKind; label: string }[] = [
  { value: 'fixed', label: 'Fixed commitment' },
  { value: 'class', label: 'Class' },
  { value: 'practice', label: 'Practice' },
  { value: 'game', label: 'Game' },
  { value: 'exam', label: 'Exam' },
  { value: 'study', label: 'Study session' },
  { value: 'block', label: 'Flexible time block' },
];

export interface EventDraft {
  id?: string;
  start?: string;
  end?: string;
  kind?: EventKind;
  title?: string;
  occurrenceDate?: string;
}

export function EventEditor({ open, onOpenChange, event, draft }: { open: boolean; onOpenChange: (o: boolean) => void; event?: CalendarEvent; draft?: EventDraft }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={event ? 'Edit event' : 'New calendar event'} description="Fixed commitments are never moved or overlapped by automatic scheduling.">
      {open && <EventForm key={event?.id ?? 'new'} event={event} draft={draft} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function EventForm({ event, draft, onDone }: { event?: CalendarEvent; draft?: EventDraft; onDone: () => void }) {
  const defStart = draft?.start ?? new Date(Math.ceil(Date.now() / 1800000) * 1800000).toISOString();
  const [title, setTitle] = useState(event?.title ?? draft?.title ?? '');
  const [kind, setKind] = useState<EventKind>(event?.kind ?? draft?.kind ?? 'fixed');
  const [start, setStart] = useState(event?.start ?? defStart);
  const [end, setEnd] = useState(event?.end ?? draft?.end ?? new Date(new Date(defStart).getTime() + 3600000).toISOString());
  const [category, setCategory] = useState(event?.category ?? 'Personal');
  const [location, setLocation] = useState(event?.location ?? '');
  const [notes, setNotes] = useState(event?.notes ?? '');
  const [repeat, setRepeat] = useState<Recurrence | null>(event?.recurrence ?? null);
  const [protectedKind, setProtectedKind] = useState<ProtectedKind | null>(event?.protectedKind ?? null);

  const save = async () => {
    const data = { title, kind, start, end, category, location, notes, recurrence: repeat, protectedKind, flexible: kind === 'block' };
    const ok = event ? await act(() => updateEvent(event.id, data), 'Event saved') : await act(() => createEvent(data), 'Added to calendar');
    if (ok !== undefined) onDone();
  };

  return (
    <div className="flex flex-col gap-4">
      <Field label="Title">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chemistry class" autoFocus />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as EventKind)}>
            {EVENT_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Category">
          <Input value={category} onChange={(e) => setCategory(e.target.value)} />
        </Field>
        <Field label="Starts">
          <Input
            type="datetime-local"
            value={toLocalInput(start)}
            onChange={(e) => {
              const v = isoFromLocalInput(e.target.value);
              if (!v) return;
              const dur = new Date(end).getTime() - new Date(start).getTime();
              setStart(v);
              setEnd(new Date(new Date(v).getTime() + Math.max(dur, 15 * 60000)).toISOString());
            }}
          />
        </Field>
        <Field label="Ends">
          <Input type="datetime-local" value={toLocalInput(end)} onChange={(e) => setEnd(isoFromLocalInput(e.target.value) ?? end)} />
        </Field>
      </div>
      {kind === 'block' && <p className="-mt-2 text-xs text-faint">Flexible blocks reserve time for a category. The scheduler prefers placing tasks of the same category inside them.</p>}
      <div>
        <Switch checked={!!repeat} onCheckedChange={(v) => setRepeat(v ? { freq: 'weekly', interval: 1, weekdays: [new Date(start).getDay()], until: null } : null)} label="Repeats" />
        {repeat && (
          <div className="mt-3 space-y-3 rounded-xl border border-line p-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Frequency">
                <Select value={repeat.freq} onChange={(e) => setRepeat({ ...repeat, freq: e.target.value as Recurrence['freq'] })}>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </Select>
              </Field>
              <Field label="Every">
                <Input type="number" min={1} value={repeat.interval} onChange={(e) => setRepeat({ ...repeat, interval: Math.max(1, Number(e.target.value) || 1) })} />
              </Field>
            </div>
            {repeat.freq === 'weekly' && (
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_SHORT.map((d, i) => (
                  <Chip key={d} active={repeat.weekdays.includes(i)} onClick={() => setRepeat({ ...repeat, weekdays: repeat.weekdays.includes(i) ? repeat.weekdays.filter((x) => x !== i) : [...repeat.weekdays, i].sort() })}>
                    {d}
                  </Chip>
                ))}
              </div>
            )}
            <Field label="Until (optional)">
              <Input type="date" value={repeat.until ?? ''} onChange={(e) => setRepeat({ ...repeat, until: e.target.value || null })} />
            </Field>
          </div>
        )}
      </div>
      <Field label="Location">
        <Input value={location} onChange={(e) => setLocation(e.target.value)} />
      </Field>
      <Field label="Treat as protected time" hint="Protected time is never used for tasks.">
        <Select value={protectedKind ?? ''} onChange={(e) => setProtectedKind((e.target.value || null) as ProtectedKind | null)}>
          <option value="">No</option>
          {['sleep', 'meal', 'recovery', 'leisure', 'personal', 'family'].map((k) => (
            <option key={k} value={k}>
              {k[0].toUpperCase() + k.slice(1)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Notes">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-[60px]" />
      </Field>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        {event && (
          <Button
            variant="danger"
            size="sm"
            onClick={async () => {
              if (await confirmAction({ title: `Delete “${event.title}”${event.recurrence ? ' and all its repeats' : ''}?`, confirmLabel: 'Delete', danger: true })) {
                await act(() => deleteEvent(event.id), 'Event deleted');
                onDone();
              }
            }}
          >
            <Trash2 /> Delete
          </Button>
        )}
        {event?.recurrence && draft?.occurrenceDate && (
          <Button size="sm" variant="ghost" onClick={() => act(() => skipOccurrence(event.id, draft.occurrenceDate ?? localDate()), 'Skipped this occurrence').then(onDone)}>
            Skip only {draft.occurrenceDate}
          </Button>
        )}
        <div className="flex-1" />
        <Button variant="primary" onClick={save} disabled={!title.trim()}>
          {event ? 'Save' : 'Add event'}
        </Button>
      </div>
    </div>
  );
}
