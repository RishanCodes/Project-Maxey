import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlarmClock, CalendarClock, Check, ChevronRight, Clock, Link2, Lock, Play, Plus, Trash2, Zap, Repeat, Split } from 'lucide-react';
import { db } from '@/db/db';
import type { Task } from '@/db/types';
import { useUI, act } from '@/app/store';
import { completeTask, createTask, deleteTask, postponeTask, reopenTask, updateTask, getPrefs } from '@/db/repo';
import { Badge, Button, Dialog, Field, Input, Select, Switch, Textarea, Chip } from './ui';
import { cn } from '@/lib/utils';
import { confirmAction } from './confirm';
import { addDays, formatDateTime, formatDuration, isoFromLocalInput, relative, toLocalInput, formatTime } from '@/lib/time';

/* ------------------------- Completion dialog ------------------------- */

const useCompletion = create<{ taskId: string | null; open: (id: string) => void; close: () => void }>((set) => ({
  taskId: null,
  open: (id) => set({ taskId: id }),
  close: () => set({ taskId: null }),
}));

/** Ask how long a task took, so the Adaptive Learning Engine has real data. */
export function requestComplete(task: Task) {
  useCompletion.getState().open(task.id);
}

export function CompleteTaskDialog() {
  const { taskId, close } = useCompletion();
  const task = useLiveQuery(() => (taskId ? db.tasks.get(taskId) : undefined), [taskId]);
  const logged = task?.timeLogs.reduce((a, b) => a + b.minutes, 0) ?? 0;
  const [minutes, setMinutes] = useState('');
  useEffect(() => {
    if (task) setMinutes(String(logged || task.estimateMinutes || ''));
  }, [task?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!taskId) return null;
  const finish = async (withTime: boolean) => {
    const n = Number(minutes);
    await act(() => completeTask(taskId, { actualMinutes: withTime && n > 0 ? n : null }), 'Task completed');
    close();
  };
  return (
    <Dialog
      open={!!taskId}
      onOpenChange={(o) => !o && close()}
      title="Nice work. How long did it take?"
      description={task ? `“${task.title}”${task.estimateMinutes ? ` · estimated ${task.estimateMinutes} min` : ''}${logged ? ` · ${logged} min logged by timer` : ''}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={() => finish(false)}>
            Skip time
          </Button>
          <Button variant="primary" onClick={() => finish(true)} disabled={!(Number(minutes) > 0)}>
            <Check /> Complete
          </Button>
        </>
      }
    >
      <Field label="Actual minutes" hint="Recorded durations improve future estimates (Adaptive Learning Engine).">
        <Input type="number" min={1} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && Number(minutes) > 0 && finish(true)} />
      </Field>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {[10, 15, 25, 30, 45, 60, 90].map((m) => (
          <Chip key={m} active={Number(minutes) === m} onClick={() => setMinutes(String(m))}>
            {m} min
          </Chip>
        ))}
      </div>
    </Dialog>
  );
}

/* ----------------------------- Task row ------------------------------ */

export function TaskCheck({ task, className }: { task: Task; className?: string }) {
  const done = task.status === 'done';
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (done) void act(() => reopenTask(task.id));
        else requestComplete(task);
      }}
      aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
      className={cn('flex size-5 shrink-0 items-center justify-center rounded-md border transition-all', done ? 'border-success bg-success/20 text-success' : 'border-line-2 hover:border-accent hover:bg-accent-soft', className)}
    >
      {done && <Check className="size-3.5" />}
    </button>
  );
}

export function TaskRow({ task, blocked, meta, score, compact }: { task: Task; blocked?: boolean; meta?: React.ReactNode; score?: number; compact?: boolean }) {
  const openTask = useUI((s) => s.openTask);
  const now = Date.now();
  const overdue = task.deadline && new Date(task.deadline).getTime() < now && task.status !== 'done';
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => openTask(task.id)}
      onKeyDown={(e) => e.key === 'Enter' && openTask(task.id)}
      className={cn('group flex cursor-pointer items-center gap-3 rounded-xl border border-transparent px-2.5 transition-colors hover:border-line hover:bg-surface-2/60', compact ? 'py-1.5' : 'py-2.5')}
    >
      <TaskCheck task={task} />
      <div className="min-w-0 flex-1">
        <div className={cn('flex items-center gap-2 text-sm', task.status === 'done' && 'text-faint line-through')}>
          <span className="truncate">{task.title}</span>
          {blocked && <Lock className="size-3.5 shrink-0 text-warning" aria-label="Blocked" />}
          {task.routineId && <Repeat className="size-3.5 shrink-0 text-faint" aria-label="Routine" />}
        </div>
        {!compact && (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-faint">
            {task.deadline && (
              <span className={cn('flex items-center gap-1', overdue && 'text-danger')}>
                <AlarmClock className="size-3" />
                {overdue ? 'Overdue · ' : ''}
                {relative(task.deadline)}
              </span>
            )}
            {task.scheduledStart && (
              <span className="flex items-center gap-1">
                <CalendarClock className="size-3" />
                {formatDateTime(task.scheduledStart)}
              </span>
            )}
            {task.estimateMinutes && (
              <span className="flex items-center gap-1">
                <Clock className="size-3" />
                {formatDuration(task.estimateMinutes)}
              </span>
            )}
            <span>{task.category}</span>
            {meta}
          </div>
        )}
      </div>
      {score != null && <span className="font-mono text-xs text-accent tabular-nums">{score.toFixed(0)}</span>}
      <ChevronRight className="size-4 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
    </div>
  );
}

/* ---------------------------- Task editor ---------------------------- */

type Draft = Partial<Task> & { title: string };

function blank(defaults?: Record<string, unknown>): Draft {
  return { title: '', notes: '', status: 'todo', kind: 'task', importance: 3, energy: 'medium', category: 'Personal', tags: [], estimateMinutes: null, deadline: null, availableFrom: null, splittable: true, dependsOn: [], parentId: null, links: {}, ...(defaults as Partial<Task>) };
}

export function TaskEditor() {
  const { taskEditor, closeTask } = useUI();
  const open = !!taskEditor;
  const existing = useLiveQuery(() => (taskEditor?.id ? db.tasks.get(taskEditor.id) : undefined), [taskEditor?.id]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeTask()} title={taskEditor?.id ? 'Task' : 'New task'} wide side>
      {open && (taskEditor?.id ? existing && <EditorBody key={existing.id} task={existing} onClose={closeTask} /> : <EditorBody key="new" defaults={taskEditor?.defaults} onClose={closeTask} />)}
    </Dialog>
  );
}

function EditorBody({ task, defaults, onClose }: { task?: Task; defaults?: Record<string, unknown>; onClose: () => void }) {
  const [d, setD] = useState<Draft>(() => (task ? { ...task } : blank(defaults)));
  const prefs = useLiveQuery(() => getPrefs(), []);
  const lists = useLiveQuery(async () => {
    const [tasks, goals, objectives, milestones, projects, items, subjects, records, nodes] = await Promise.all([
      db.tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled').toArray(),
      db.goals.toArray(),
      db.objectives.toArray(),
      db.milestones.toArray(),
      db.projects.toArray(),
      db.projectItems.toArray(),
      db.subjects.toArray(),
      db.academicRecords.toArray(),
      db.skillNodes.toArray(),
    ]);
    return { tasks, goals, objectives, milestones, projects, items, subjects, records, nodes };
  }, []);
  const subtasks = useLiveQuery(() => (task ? db.tasks.where('parentId').equals(task.id).toArray() : Promise.resolve([] as Task[])), [task?.id]) ?? [];
  const [newSub, setNewSub] = useState('');
  const { setTimer, timer } = useUI();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setLink = (k: keyof Task['links'], v: string) => setD((x) => ({ ...x, links: { ...x.links, [k]: v || undefined } }));
  const depOptions = useMemo(() => (lists?.tasks ?? []).filter((t) => t.id !== task?.id && t.parentId !== task?.id), [lists, task?.id]);
  const blockers = (d.dependsOn ?? []).map((id) => lists?.tasks.find((t) => t.id === id)).filter(Boolean) as Task[];

  const save = async () => {
    const payload: Draft = { ...d, title: d.title.trim() };
    if (task) {
      const ok = await act(() => updateTask(task.id, payload), 'Saved');
      if (ok) onClose();
    } else {
      const ok = await act(() => createTask({ ...payload, status: payload.status === 'inbox' && (payload.deadline || payload.estimateMinutes) ? 'todo' : payload.status }), 'Task created');
      if (ok) onClose();
    }
  };

  const milestonesForObjective = lists?.milestones ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Input value={d.title} onChange={(e) => set('title', e.target.value)} placeholder="What needs doing?" className="h-12 text-base font-medium" autoFocus={!task} aria-label="Title" onKeyDown={(e) => e.key === 'Enter' && save()} />

      {task && (
        <div className="flex flex-wrap items-center gap-2">
          {task.status !== 'done' ? (
            <Button variant="primary" size="sm" onClick={() => { onClose(); requestComplete(task); }}>
              <Check /> Complete
            </Button>
          ) : (
            <Button size="sm" onClick={() => act(() => reopenTask(task.id), 'Reopened')}>
              Reopen
            </Button>
          )}
          {task.status !== 'done' && (
            <Button size="sm" onClick={() => setTimer(timer?.taskId === task.id ? null : { taskId: task.id, start: new Date().toISOString() })} disabled={!!timer && timer.taskId !== task.id}>
              <Play /> {timer?.taskId === task.id ? 'Timer running' : 'Start timer'}
            </Button>
          )}
          {task.status !== 'done' && (
            <Button size="sm" variant="ghost" onClick={() => act(() => postponeTask(task.id, addDays(new Date(), 1)), 'Postponed to tomorrow').then(onClose)}>
              <AlarmClock /> Tomorrow
            </Button>
          )}
          <div className="flex-1" />
          <Button size="sm" variant="danger" onClick={async () => (await confirmAction({ title: `Delete “${task.title}”?`, body: subtasks.length ? `Its ${subtasks.length} subtasks will be deleted too. This can’t be undone.` : 'This can’t be undone.', confirmLabel: 'Delete', danger: true })) && act(() => deleteTask(task.id), 'Deleted').then(onClose)}>
            <Trash2 />
          </Button>
        </div>
      )}

      {blockers.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/5 p-3 text-sm text-warning">
          <Lock className="mt-0.5 size-4 shrink-0" /> Blocked by {blockers.map((b) => `“${b.title}”`).join(', ')}. GODSPEED Core won’t recommend it until those are done.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Status">
          <Select value={d.status} onChange={(e) => set('status', e.target.value as Task['status'])}>
            <option value="inbox">Inbox</option>
            <option value="todo">To do</option>
            <option value="in_progress">In progress</option>
            <option value="done">Done</option>
            <option value="cancelled">Cancelled</option>
          </Select>
        </Field>
        <Field label="Importance">
          <Select value={d.importance} onChange={(e) => set('importance', Number(e.target.value) as Task['importance'])}>
            {[1, 2, 3, 4, 5].map((i) => (
              <option key={i} value={i}>
                {i} {i === 5 ? '· critical' : i === 1 ? '· low' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Energy needed">
          <Select value={d.energy} onChange={(e) => set('energy', e.target.value as Task['energy'])}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </Select>
        </Field>
        <Field label="Category">
          <Select value={d.category} onChange={(e) => set('category', e.target.value)}>
            {[...new Set([...(prefs?.categories ?? []), d.category ?? 'Personal', ...(lists?.subjects.map((s) => s.name) ?? [])])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Kind">
          <Select value={d.kind} onChange={(e) => set('kind', e.target.value as Task['kind'])}>
            {['task', 'study', 'training', 'feature', 'bug', 'review', 'routine'].map((k) => (
              <option key={k} value={k}>
                {k[0].toUpperCase() + k.slice(1)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Estimate (min)">
          <Input type="number" min={1} value={d.estimateMinutes ?? ''} onChange={(e) => set('estimateMinutes', e.target.value ? Number(e.target.value) : null)} placeholder="e.g. 45" />
        </Field>
        <Field label="Deadline" className="col-span-2 sm:col-span-1">
          <Input type="datetime-local" value={toLocalInput(d.deadline)} onChange={(e) => set('deadline', isoFromLocalInput(e.target.value))} />
        </Field>
        <Field label="Not before" hint="Hidden from recommendations until then" className="col-span-2 sm:col-span-1">
          <Input type="datetime-local" value={toLocalInput(d.availableFrom)} onChange={(e) => set('availableFrom', isoFromLocalInput(e.target.value))} />
        </Field>
        <Field label="Scheduled start" className="col-span-2 sm:col-span-1">
          <Input
            type="datetime-local"
            value={toLocalInput(d.scheduledStart)}
            onChange={(e) => {
              const s = isoFromLocalInput(e.target.value);
              setD((x) => ({ ...x, scheduledStart: s, scheduledEnd: s ? new Date(new Date(s).getTime() + (x.estimateMinutes ?? 30) * 60000).toISOString() : null, scheduledBlocks: [] }));
            }}
          />
        </Field>
      </div>

      <Switch checked={!!d.splittable} onCheckedChange={(v) => set('splittable', v)} label={<span className="flex items-center gap-1.5"><Split className="size-3.5 text-faint" /> Can be split across several sessions</span>} />

      <Field label="Notes">
        <Textarea value={d.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Details, links, acceptance criteria…" />
      </Field>

      <Field label="Tags" hint="Comma separated">
        <Input value={(d.tags ?? []).join(', ')} onChange={(e) => set('tags', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} />
      </Field>

      <div>
        <div className="mb-2 flex items-center gap-2 text-[13px] font-medium text-muted">
          <Zap className="size-3.5 text-accent" /> Depends on
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(d.dependsOn ?? []).map((id) => {
            const t = lists?.tasks.find((x) => x.id === id);
            return (
              <Chip key={id} active onClick={() => set('dependsOn', (d.dependsOn ?? []).filter((x) => x !== id))}>
                {t?.title ?? 'Completed task'} ✕
              </Chip>
            );
          })}
          <Select className="h-7 w-auto min-w-[160px] text-xs" value="" onChange={(e) => e.target.value && set('dependsOn', [...(d.dependsOn ?? []), e.target.value])} aria-label="Add dependency">
            <option value="">+ Add prerequisite…</option>
            {depOptions.filter((t) => !(d.dependsOn ?? []).includes(t.id)).map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center gap-2 text-[13px] font-medium text-muted">
          <Link2 className="size-3.5 text-accent" /> Linked to
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <Select value={d.links?.milestoneId ?? ''} onChange={(e) => setLink('milestoneId', e.target.value)} aria-label="Milestone">
            <option value="">Milestone (Objectives)…</option>
            {milestonesForObjective.map((m) => {
              const o = lists?.objectives.find((x) => x.id === m.objectiveId);
              return (
                <option key={m.id} value={m.id}>
                  {o ? `${o.title} › ` : ''}
                  {m.title}
                </option>
              );
            })}
          </Select>
          <Select value={d.links?.goalId ?? ''} onChange={(e) => setLink('goalId', e.target.value)} aria-label="Goal">
            <option value="">Goal…</option>
            {lists?.goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </Select>
          <Select value={d.links?.projectId ?? ''} onChange={(e) => setD((x) => ({ ...x, links: { ...x.links, projectId: e.target.value || undefined, projectItemId: undefined } }))} aria-label="Project">
            <option value="">Project…</option>
            {lists?.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </Select>
          {d.links?.projectId && (
            <Select value={d.links?.projectItemId ?? ''} onChange={(e) => setLink('projectItemId', e.target.value)} aria-label="Feature or bug">
              <option value="">Feature / bug…</option>
              {lists?.items.filter((i) => i.projectId === d.links?.projectId).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.type}: {i.title}
                </option>
              ))}
            </Select>
          )}
          <Select value={d.links?.academicRecordId ?? ''} onChange={(e) => {
            const r = lists?.records.find((x) => x.id === e.target.value);
            setD((x) => ({ ...x, links: { ...x.links, academicRecordId: r?.id, subjectId: r?.subjectId ?? x.links?.subjectId }, deadline: x.deadline ?? r?.dueAt ?? null }));
          }} aria-label="Assignment or exam">
            <option value="">Assignment / exam…</option>
            {lists?.records.filter((r) => r.status !== 'graded').map((r) => (
              <option key={r.id} value={r.id}>
                {lists.subjects.find((s) => s.id === r.subjectId)?.name}: {r.title}
              </option>
            ))}
          </Select>
          <Select value={d.links?.skillNodeId ?? ''} onChange={(e) => setLink('skillNodeId', e.target.value)} aria-label="Skill">
            <option value="">Skill (practice time)…</option>
            {lists?.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {task && (
        <div>
          <div className="mb-2 text-[13px] font-medium text-muted">Subtasks</div>
          <div className="flex flex-col">
            {subtasks.map((s) => (
              <TaskRow key={s.id} task={s} compact />
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <Input value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="Add a subtask" onKeyDown={(e) => {
              if (e.key === 'Enter' && newSub.trim()) {
                void act(() => createTask({ title: newSub, parentId: task.id, category: task.category, links: task.links, deadline: task.deadline, status: 'todo' })).then(() => setNewSub(''));
              }
            }} />
            <Button size="icon" aria-label="Add subtask" disabled={!newSub.trim()} onClick={() => act(() => createTask({ title: newSub, parentId: task.id, category: task.category, links: task.links, deadline: task.deadline, status: 'todo' })).then(() => setNewSub(''))}>
              <Plus />
            </Button>
          </div>
        </div>
      )}

      {task && task.timeLogs.length > 0 && (
        <div>
          <div className="mb-2 text-[13px] font-medium text-muted">Time logged</div>
          <div className="flex flex-wrap gap-1.5">
            {task.timeLogs.map((l, i) => (
              <Badge key={i}>
                {formatTime(l.start)} · {l.minutes} min
              </Badge>
            ))}
          </div>
        </div>
      )}

      {task && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
          <span>Created {formatDateTime(task.createdAt)}</span>
          {task.completedAt && <span>Completed {formatDateTime(task.completedAt)}</span>}
          {task.actualMinutes != null && <span>Actual {task.actualMinutes} min</span>}
          {task.postponeCount > 0 && <span>Postponed {task.postponeCount}×</span>}
          {task.urgencyBoost > 0 && <span className="text-warning">Urgency +{task.urgencyBoost} (automation)</span>}
        </div>
      )}

      <div className="sticky bottom-0 -mx-5 -mb-4 flex justify-end gap-2 border-t border-line bg-[#0e141f] px-5 py-3">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" onClick={save} disabled={!d.title.trim()}>
          {task ? 'Save changes' : 'Create task'}
        </Button>
      </div>
    </div>
  );
}
