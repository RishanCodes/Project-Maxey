import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Brain, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Inbox, ListTodo, Plus, Repeat, Trash2, Search, Pencil } from 'lucide-react';
import { db } from '@/db/db';
import type { CalendarEvent, Routine, Task } from '@/db/types';
import { useCoreContext, useNow } from '@/hooks/data';
import { useUI, act } from '@/app/store';
import { agendaFor, type AgendaItem } from '@/components/agenda';
import { EventEditor, type EventDraft } from '@/components/event-editor';
import { TaskRow } from '@/components/task-editor';
import { Badge, Button, Card, CardBody, CardHeader, Chip, Dialog, EmptyState, Field, Input, PageHeader, Segmented, Select, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { confirmAction } from '@/components/confirm';
import { expandEvents, expandProtected, findConflicts } from '@/core/calendar';
import { createRoutine, deleteRoutine, deleteTask, updateRoutine, updateTask, getPrefs } from '@/db/repo';
import { cn } from '@/lib/utils';
import { addDays, formatDate, formatDuration, formatTime, hhmmToMinutes, localDate, startOfDay, startOfMonth, startOfWeek, WEEKDAY_SHORT, relative } from '@/lib/time';

type View = 'day' | 'week' | 'month';

export function Planner() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const ctx = useCoreContext();
  const [tab, setTab] = useState(params.get('tab') ?? 'calendar');
  const [view, setView] = useState<View>(() => (window.innerWidth < 768 ? 'day' : 'week'));
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [eventOpen, setEventOpen] = useState(false);
  const [editing, setEditing] = useState<{ event?: CalendarEvent; draft?: EventDraft }>({});
  const openTask = useUI((s) => s.openTask);

  useEffect(() => {
    if (params.get('new') === 'event') {
      setEditing({});
      setEventOpen(true);
      params.delete('new');
      setParams(params, { replace: true });
    }
  }, [params, setParams]);

  const range = view === 'day' ? { from: cursor, days: 1 } : view === 'week' ? { from: startOfWeek(cursor), days: 7 } : { from: startOfWeek(startOfMonth(cursor)), days: 42 };
  const conflicts = useMemo(() => {
    if (!ctx) return [];
    const a = startOfDay(new Date());
    const b = addDays(a, 7);
    return findConflicts([...expandEvents(ctx.events, a, b), ...expandProtected(ctx.prefs.protectedTime, a, b)].filter((o) => !(o.kind === 'block' && o.flexible))).filter((c) => c.severity === 'hard');
  }, [ctx]);

  if (!ctx) return null;
  const items = agendaFor(range.from, range.days, ctx.events, ctx.prefs, ctx.tasks);
  const inboxCount = ctx.tasks.filter((t) => t.status === 'inbox').length;

  const openItem = (i: AgendaItem) => {
    if (i.taskId) openTask(i.taskId);
    else if (i.eventId) {
      const ev = ctx.events.find((e) => e.id === i.eventId);
      if (ev) {
        setEditing({ event: ev, draft: { occurrenceDate: localDate(i.start) } });
        setEventOpen(true);
      }
    }
  };
  const newAt = (start: Date) => {
    setEditing({ draft: { start: start.toISOString(), end: new Date(start.getTime() + 3600000).toISOString() } });
    setEventOpen(true);
  };
  const step = (dir: -1 | 1) => setCursor((c) => (view === 'day' ? addDays(c, dir) : view === 'week' ? addDays(c, 7 * dir) : new Date(c.getFullYear(), c.getMonth() + dir, 1)));
  const title = view === 'day' ? formatDate(cursor, { weekday: 'long', month: 'long', day: 'numeric' }) : view === 'week' ? `Week of ${formatDate(startOfWeek(cursor), { month: 'long', day: 'numeric' })}` : formatDate(cursor, { month: 'long', year: 'numeric' });

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="03 · Planner"
        title="Planner"
        subtitle="Commitments, tasks, routines and protected time in one place."
        actions={
          <>
            <Button size="sm" onClick={() => { setEditing({}); setEventOpen(true); }}>
              <CalendarPlus /> Event
            </Button>
            <Button size="sm" onClick={() => openTask(null)}>
              <Plus /> Task
            </Button>
            <Button size="sm" variant="primary" onClick={() => navigate(view === 'day' ? '/core?run=plan-today' : '/core?run=plan-week')}>
              <Brain /> Auto-schedule
            </Button>
          </>
        }
      />

      {conflicts.length > 0 && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="flex-1">
            <div className="font-medium text-warning">{conflicts.length} scheduling conflict{conflicts.length === 1 ? '' : 's'} this week</div>
            <ul className="mt-1 space-y-0.5 text-muted">
              {conflicts.slice(0, 3).map((c, i) => (
                <li key={i}>{c.description}</li>
              ))}
            </ul>
          </div>
          <Button size="sm" variant="ghost" onClick={() => navigate('/core?run=conflicts')}>
            Resolve
          </Button>
        </div>
      )}

      <Tabs value={tab} onValueChange={(v) => setTab(v)}>
        <TabsList>
          <TabsTrigger value="calendar">
            <CalendarDays /> Calendar
          </TabsTrigger>
          <TabsTrigger value="tasks">
            <ListTodo /> Tasks
          </TabsTrigger>
          <TabsTrigger value="inbox">
            <Inbox /> Inbox {inboxCount > 0 && <Badge tone="accent">{inboxCount}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="routines">
            <Repeat /> Routines
          </TabsTrigger>
        </TabsList>

        <TabsContent value="calendar">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Segmented<View> value={view} onChange={setView} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" onClick={() => step(-1)} aria-label="Previous">
                <ChevronLeft />
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setCursor(startOfDay(new Date()))}>
                Today
              </Button>
              <Button variant="ghost" size="icon" onClick={() => step(1)} aria-label="Next">
                <ChevronRight />
              </Button>
            </div>
            <div className="font-display text-lg font-semibold">{title}</div>
          </div>
          <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
            <Card className="min-w-0 overflow-hidden">
              {view === 'month' ? (
                <MonthGrid month={cursor} from={range.from} items={items} tasks={ctx.tasks} onPickDay={(d) => { setCursor(d); setView('day'); }} />
              ) : (
                <TimeGrid days={view === 'day' ? [cursor] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i))} items={items} dayStart={ctx.prefs.planning.dayStart} dayEnd={ctx.prefs.planning.dayEnd} onItem={openItem} onEmpty={newAt} deadlines={ctx.tasks.filter((t) => t.deadline && t.status !== 'done' && t.status !== 'cancelled')} />
              )}
            </Card>
            <Unscheduled tasks={ctx.openTasks.filter((t) => !t.scheduledStart && t.status !== 'inbox' && !ctx.parentTaskIds.has(t.id))} blocked={ctx.blockedTaskIds} />
          </div>
        </TabsContent>

        <TabsContent value="tasks">
          <TaskList tasks={ctx.tasks} blocked={ctx.blockedTaskIds} categories={ctx.prefs.categories} />
        </TabsContent>

        <TabsContent value="inbox">
          <InboxView tasks={ctx.tasks.filter((t) => t.status === 'inbox')} />
        </TabsContent>

        <TabsContent value="routines">
          <Routines />
        </TabsContent>
      </Tabs>

      <EventEditor open={eventOpen} onOpenChange={setEventOpen} event={editing.event} draft={editing.draft} />
    </div>
  );
}

/* ------------------------------- Time grid ------------------------------ */

const HOUR_PX = 52;

function TimeGrid({ days, items, dayStart, dayEnd, onItem, onEmpty, deadlines }: { days: Date[]; items: AgendaItem[]; dayStart: string; dayEnd: string; onItem: (i: AgendaItem) => void; onEmpty: (d: Date) => void; deadlines: Task[] }) {
  const now = useNow(60_000);
  const startH = Math.max(0, Math.floor(hhmmToMinutes(dayStart) / 60) - 1);
  const endH = Math.min(24, Math.ceil(hhmmToMinutes(dayEnd) / 60) + 1);
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const multi = days.length > 1;
  return (
    <div className="overflow-x-auto">
      <div className={cn('min-w-full', multi && 'min-w-[760px]')}>
        <div className="sticky top-0 z-10 grid border-b border-line bg-[#0f1520]" style={{ gridTemplateColumns: `52px repeat(${days.length}, minmax(0, 1fr))` }}>
          <div />
          {days.map((d) => {
            const today = localDate(d) === localDate(now);
            const dl = deadlines.filter((t) => localDate(t.deadline!) === localDate(d));
            const allDay = items.filter((i) => i.allDay && localDate(i.start) === localDate(d));
            return (
              <div key={d.toISOString()} className="border-l border-line px-2 py-2">
                <div className={cn('text-xs font-semibold', today ? 'text-accent' : 'text-muted')}>
                  {WEEKDAY_SHORT[d.getDay()]} <span className={cn('ml-0.5 font-display text-base', today && 'rounded-md bg-accent px-1.5 text-[#06101f]')}>{d.getDate()}</span>
                </div>
                {[...allDay.map((a) => a.title), ...dl.map((t) => `⏰ ${t.title}`)].slice(0, 2).map((x, i) => (
                  <div key={i} className="mt-1 truncate rounded bg-warning/10 px-1 text-[10px] text-warning">
                    {x}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <div className="relative grid" style={{ gridTemplateColumns: `52px repeat(${days.length}, minmax(0, 1fr))` }}>
          <div>
            {hours.map((h, i) => (
              <div key={h} className="relative border-b border-line/50 pr-2 text-right text-[10px] text-faint" style={{ height: HOUR_PX }}>
                <span className={cn('relative', i === 0 ? 'top-0.5' : '-top-1.5')}>{h === 0 ? '' : formatTime(new Date(2000, 0, 1, h))}</span>
              </div>
            ))}
          </div>
          {days.map((d) => {
            const dayItems = items.filter((i) => !i.allDay && i.end > d && i.start < addDays(d, 1));
            const lanes = layoutLanes(dayItems);
            const isToday = localDate(d) === localDate(now);
            return (
              <div key={d.toISOString()} className="relative border-l border-line">
                {hours.map((h) => (
                  <button key={h} className="block w-full border-b border-line/50 hover:bg-accent/5" style={{ height: HOUR_PX }} onClick={() => { const x = new Date(d); x.setHours(h, 0, 0, 0); onEmpty(x); }} aria-label={`New event at ${h}:00`} />
                ))}
                {dayItems.map((i) => {
                  const s = Math.max(i.start.getTime(), d.getTime() + startH * 3600000);
                  const e = Math.min(i.end.getTime(), d.getTime() + endH * 3600000);
                  if (e <= s) return null;
                  const top = ((s - d.getTime()) / 3600000 - startH) * HOUR_PX;
                  const height = Math.max(18, ((e - s) / 3600000) * HOUR_PX - 2);
                  const { lane, count } = lanes.get(i.key)!;
                  return (
                    <button
                      key={i.key}
                      onClick={() => onItem(i)}
                      className={cn(
                        'absolute overflow-hidden rounded-lg border px-1.5 py-1 text-left text-[11px] leading-tight transition-colors',
                        i.kind === 'protected' && 'cursor-default border-violet/20 bg-[repeating-linear-gradient(135deg,rgba(164,139,255,0.08)_0_6px,transparent_6px_12px)] text-violet/80',
                        i.kind === 'event' && (i.sub === 'Time block' ? 'border-dashed border-accent/40 bg-accent/5 text-accent' : 'border-line-2 bg-[#1a2436] text-text hover:border-accent/50'),
                        i.kind === 'task' && (i.done ? 'border-success/30 bg-success/10 text-success line-through' : 'border-accent/50 bg-accent/15 text-text hover:bg-accent/25'),
                      )}
                      style={{ top, height, left: `calc(${(lane / count) * 100}% + 2px)`, width: `calc(${100 / count}% - 4px)` }}
                      title={`${i.title} · ${formatTime(i.start)}–${formatTime(i.end)}`}
                    >
                      <div className="truncate font-medium">{i.title}</div>
                      {height > 30 && <div className="truncate opacity-70">{formatTime(i.start)}–{formatTime(i.end)}</div>}
                    </button>
                  );
                })}
                {isToday && now.getHours() >= startH && now.getHours() < endH && (
                  <div className="pointer-events-none absolute inset-x-0 z-10 h-px bg-danger shadow-[0_0_6px_var(--color-danger)]" style={{ top: ((now.getTime() - d.getTime()) / 3600000 - startH) * HOUR_PX }}>
                    <span className="absolute -left-1 -top-1 size-2 rounded-full bg-danger" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Assigns overlapping items to side-by-side lanes. */
function layoutLanes(items: AgendaItem[]): Map<string, { lane: number; count: number }> {
  const sorted = [...items].sort((a, b) => a.start.getTime() - b.start.getTime());
  const out = new Map<string, { lane: number; count: number }>();
  let cluster: AgendaItem[] = [];
  let clusterEnd = 0;
  const flush = () => {
    const laneEnds: number[] = [];
    const assigned: [AgendaItem, number][] = [];
    for (const it of cluster) {
      let lane = laneEnds.findIndex((e) => e <= it.start.getTime());
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = it.end.getTime();
      assigned.push([it, lane]);
    }
    for (const [it, lane] of assigned) out.set(it.key, { lane, count: laneEnds.length });
    cluster = [];
  };
  for (const it of sorted) {
    if (cluster.length && it.start.getTime() >= clusterEnd) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.end.getTime());
  }
  flush();
  return out;
}

function MonthGrid({ month, from, items, tasks, onPickDay }: { month: Date; from: Date; items: AgendaItem[]; tasks: Task[]; onPickDay: (d: Date) => void }) {
  const today = localDate();
  const days = Array.from({ length: 42 }, (_, i) => addDays(from, i));
  return (
    <div>
      <div className="grid grid-cols-7 border-b border-line">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <div key={d} className="px-2 py-2 text-center text-[11px] font-semibold uppercase text-faint">
            {WEEKDAY_SHORT[d]}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const ds = localDate(d);
          const evs = items.filter((i) => i.kind !== 'protected' && localDate(i.start) === ds);
          const due = tasks.filter((t) => t.deadline && localDate(t.deadline) === ds && t.status !== 'cancelled');
          const inMonth = d.getMonth() === month.getMonth();
          return (
            <button key={ds} onClick={() => onPickDay(d)} className={cn('min-h-[92px] border-b border-l border-line p-1.5 text-left align-top transition-colors hover:bg-surface-2', !inMonth && 'opacity-40')}>
              <div className={cn('mb-1 inline-flex size-6 items-center justify-center rounded-md text-xs font-semibold', ds === today ? 'bg-accent text-[#06101f]' : 'text-muted')}>{d.getDate()}</div>
              <div className="space-y-0.5">
                {evs.slice(0, 3).map((e) => (
                  <div key={e.key} className={cn('truncate rounded px-1 text-[10px]', e.kind === 'task' ? 'bg-accent/15 text-accent' : 'bg-[#1a2436] text-muted')}>
                    {e.title}
                  </div>
                ))}
                {due.slice(0, 2).map((t) => (
                  <div key={t.id} className={cn('truncate rounded px-1 text-[10px]', t.status === 'done' ? 'text-faint line-through' : 'bg-warning/10 text-warning')}>
                    ⏰ {t.title}
                  </div>
                ))}
                {evs.length + due.length > 5 && <div className="text-[10px] text-faint">+{evs.length + due.length - 5} more</div>}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Unscheduled({ tasks, blocked }: { tasks: Task[]; blocked: Set<string> }) {
  const navigate = useNavigate();
  const sorted = [...tasks].sort((a, b) => (a.deadline ?? '9').localeCompare(b.deadline ?? '9'));
  return (
    <Card className="h-fit">
      <CardHeader title="Unscheduled" icon={ListTodo} subtitle={`${tasks.length} open task${tasks.length === 1 ? '' : 's'} without a time`} />
      <CardBody>
        {tasks.length === 0 ? (
          <EmptyState compact icon={ListTodo} title="Everything has a time" />
        ) : (
          <>
            <div className="max-h-[420px] overflow-y-auto">
              {sorted.slice(0, 30).map((t) => (
                <TaskRow key={t.id} task={t} blocked={blocked.has(t.id)} compact />
              ))}
            </div>
            <Button className="mt-3 w-full" size="sm" onClick={() => navigate('/core?run=plan-week')}>
              <Brain /> Schedule these automatically
            </Button>
          </>
        )}
      </CardBody>
    </Card>
  );
}

/* --------------------------------- Lists -------------------------------- */

function TaskList({ tasks, blocked, categories }: { tasks: Task[]; blocked: Set<string>; categories: string[] }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [showDone, setShowDone] = useState(false);
  const now = new Date();
  const endToday = addDays(startOfDay(now), 1);
  const filtered = tasks.filter((t) => t.status !== 'inbox' && !t.parentId && (!cat || t.category === cat) && (!q || t.title.toLowerCase().includes(q.toLowerCase()) || t.tags.some((x) => x.includes(q.toLowerCase()))));
  const open = filtered.filter((t) => t.status !== 'done' && t.status !== 'cancelled');
  const groups: { label: string; items: Task[]; tone?: string }[] = [
    { label: 'Overdue', items: open.filter((t) => t.deadline && new Date(t.deadline) < now), tone: 'text-danger' },
    { label: 'Due today', items: open.filter((t) => t.deadline && new Date(t.deadline) >= now && new Date(t.deadline) < endToday) },
    { label: 'Upcoming', items: open.filter((t) => t.deadline && new Date(t.deadline) >= endToday).sort((a, b) => a.deadline!.localeCompare(b.deadline!)) },
    { label: 'No deadline', items: open.filter((t) => !t.deadline) },
  ];
  const done = filtered.filter((t) => t.status === 'done').sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3 top-3 size-4 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter tasks" className="pl-9" />
        </div>
        <Select value={cat} onChange={(e) => setCat(e.target.value)} className="w-auto">
          <option value="">All categories</option>
          {[...new Set([...categories, ...tasks.map((t) => t.category)])].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
        <Chip active={showDone} onClick={() => setShowDone((s) => !s)}>
          Show completed
        </Chip>
      </div>
      {open.length === 0 && !showDone && <EmptyState icon={ListTodo} title="No open tasks" />}
      {groups.filter((g) => g.items.length).map((g) => (
        <Card key={g.label}>
          <CardHeader title={<span className={g.tone}>{g.label} · {g.items.length}</span>} />
          <CardBody className="pt-0">
            {g.items.map((t) => (
              <TaskRow key={t.id} task={t} blocked={blocked.has(t.id)} />
            ))}
          </CardBody>
        </Card>
      ))}
      {showDone && (
        <Card>
          <CardHeader title={`Completed · ${done.length}`} />
          <CardBody className="pt-0">
            {done.slice(0, 50).map((t) => (
              <TaskRow key={t.id} task={t} meta={t.actualMinutes ? <span>took {formatDuration(t.actualMinutes)}</span> : null} />
            ))}
          </CardBody>
        </Card>
      )}
    </div>
  );
}

function InboxView({ tasks }: { tasks: Task[] }) {
  const openTask = useUI((s) => s.openTask);
  if (!tasks.length) return <EmptyState icon={Inbox} title="Inbox zero">Quick-captured tasks without a deadline land here until you sort them.</EmptyState>;
  return (
    <Card>
      <CardBody className="pt-4">
        {tasks.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-0">
            <div className="min-w-0 flex-1">
              <div className="text-sm">{t.title}</div>
              <div className="text-xs text-faint">Captured {relative(t.createdAt)}</div>
            </div>
            <Button size="sm" onClick={() => act(() => updateTask(t.id, { status: 'todo' }), 'Moved to tasks')}>
              To do
            </Button>
            <Button size="sm" variant="ghost" onClick={() => openTask(t.id)}>
              <Pencil /> Details
            </Button>
            <Button size="sm" variant="ghost" aria-label="Delete" onClick={async () => (await confirmAction({ title: `Delete “${t.title}”?`, confirmLabel: 'Delete', danger: true })) && act(() => deleteTask(t.id))}>
              <Trash2 />
            </Button>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

function Routines() {
  const routines = useLiveQuery(() => db.routines.toArray(), []) ?? [];
  const [editing, setEditing] = useState<Routine | null | 'new'>(null);
  return (
    <div className="space-y-3">
      <div className="flex justify-between">
        <p className="text-sm text-muted">Routines create a task for each day they occur (7 days ahead). Completion history stays with each day’s task.</p>
        <Button size="sm" variant="primary" onClick={() => setEditing('new')}>
          <Plus /> Routine
        </Button>
      </div>
      {routines.length === 0 ? (
        <EmptyState icon={Repeat} title="No routines yet">Add recurring habits like reading, stretching or shooting practice.</EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {routines.map((r) => (
            <Card key={r.id} className="p-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{r.title}</div>
                  <div className="mt-0.5 text-xs text-muted">
                    {r.recurrence.freq === 'daily' ? (r.recurrence.interval > 1 ? `Every ${r.recurrence.interval} days` : 'Every day') : `Weekly on ${r.recurrence.weekdays.map((d) => WEEKDAY_SHORT[d]).join(', ')}`} · {r.durationMinutes} min{r.preferredTime ? ` at ${r.preferredTime}` : ''} · {r.category}
                  </div>
                </div>
                <Switch checked={r.active} onCheckedChange={(v) => act(() => updateRoutine(r.id, { active: v }))} />
              </div>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                  <Pencil /> Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={async () => (await confirmAction({ title: `Delete routine “${r.title}”?`, body: 'Future occurrences are removed; completed ones stay in your history.', confirmLabel: 'Delete', danger: true })) && act(() => deleteRoutine(r.id), 'Routine deleted')}>
                  <Trash2 /> Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <RoutineDialog routine={editing === 'new' ? null : editing} open={editing !== null} onClose={() => setEditing(null)} />
    </div>
  );
}

function RoutineDialog({ routine, open, onClose }: { routine: Routine | null; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={routine ? 'Edit routine' : 'New routine'}>
      {open && <RoutineForm routine={routine} onClose={onClose} />}
    </Dialog>
  );
}

function RoutineForm({ routine, onClose }: { routine: Routine | null; onClose: () => void }) {
  const prefs = useLiveQuery(() => getPrefs(), []);
  const [title, setTitle] = useState(routine?.title ?? '');
  const [category, setCategory] = useState(routine?.category ?? 'Personal');
  const [duration, setDuration] = useState(routine?.durationMinutes ?? 20);
  const [time, setTime] = useState(routine?.preferredTime ?? '');
  const [freq, setFreq] = useState(routine?.recurrence.freq ?? 'daily');
  const [weekdays, setWeekdays] = useState<number[]>(routine?.recurrence.weekdays ?? [1, 3, 5]);
  const [energy, setEnergy] = useState(routine?.energy ?? 'medium');
  const save = async () => {
    const data = { title, category, durationMinutes: duration, preferredTime: time || null, energy, recurrence: { freq, interval: 1, weekdays: freq === 'weekly' ? weekdays : [], until: null } } as Partial<Routine> & { title: string };
    const ok = routine ? await act(() => updateRoutine(routine.id, data), 'Routine saved') : await act(() => createRoutine(data), 'Routine created');
    if (ok !== undefined) onClose();
  };
  return (
    <div className="space-y-4">
      <Field label="Title">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Duration (min)">
          <Input type="number" min={5} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
        </Field>
        <Field label="Preferred time" hint="Optional">
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {[...new Set([...(prefs?.categories ?? []), category])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Energy">
          <Select value={energy} onChange={(e) => setEnergy(e.target.value as Routine['energy'])}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </Select>
        </Field>
      </div>
      <Segmented value={freq} onChange={(v) => setFreq(v)} options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Specific days' }]} />
      {freq === 'weekly' && (
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAY_SHORT.map((d, i) => (
            <Chip key={d} active={weekdays.includes(i)} onClick={() => setWeekdays(weekdays.includes(i) ? weekdays.filter((x) => x !== i) : [...weekdays, i].sort())}>
              {d}
            </Chip>
          ))}
        </div>
      )}
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" onClick={save} disabled={!title.trim() || (freq === 'weekly' && !weekdays.length)}>
          Save
        </Button>
      </div>
    </div>
  );
}
