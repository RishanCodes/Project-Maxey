import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, CheckCircle2, Circle, Flag, Link2, Lock, MessageSquarePlus, Pencil, Plus, Target, Trash2, TrendingUp } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { db } from '@/db/db';
import type { CompletionCriteria, Goal, GoalStatus, Milestone, Objective, SkillState } from '@/db/types';
import { SKILL_STATES } from '@/db/types';
import { findBlockedObjectives, goalProgress, type ProgressInputs } from '@/core/engines/goal';
import {
  addReviewNote,
  createGoal,
  createMilestone,
  createObjective,
  deleteGoal,
  deleteMilestone,
  deleteObjective,
  setMilestoneMetric,
  updateGoal,
  updateMilestone,
  updateObjective,
} from '@/db/repo';
import { act, useUI } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { TaskRow } from '@/components/task-editor';
import { Badge, Button, Card, CardBody, CardHeader, Chip, Dialog, EmptyState, Field, Input, PageHeader, Progress, Ring, Select, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';
import { formatDate, formatDateTime, relative } from '@/lib/time';

const STATUS_TONE: Record<GoalStatus, 'accent' | 'warning' | 'success' | 'neutral'> = { active: 'accent', paused: 'warning', completed: 'success', abandoned: 'neutral' };

function useObjectivesData() {
  return useLiveQuery(async () => {
    const [goals, objectives, milestones, tasks, skillNodes, academicRecords, projects, skillTrees, snapshots] = await Promise.all([
      db.goals.toArray(),
      db.objectives.toArray(),
      db.milestones.toArray(),
      db.tasks.toArray(),
      db.skillNodes.toArray(),
      db.academicRecords.toArray(),
      db.projects.toArray(),
      db.skillTrees.toArray(),
      db.progressSnapshots.filter((s) => s.entityType === 'goal').toArray(),
    ]);
    return { goals, objectives, milestones, tasks, skillNodes, academicRecords, projects, skillTrees, snapshots };
  });
}

export function Objectives() {
  const data = useObjectivesData();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<GoalStatus | 'all'>('active');
  const [goalDialog, setGoalDialog] = useState<{ open: boolean; goal?: Goal }>({ open: false });
  const selectedId = params.get('goal');

  const inputs: ProgressInputs | null = data ? { tasks: data.tasks, skillNodes: data.skillNodes, academicRecords: data.academicRecords } : null;
  const progress = useMemo(() => {
    if (!data || !inputs) return new Map<string, ReturnType<typeof goalProgress>>();
    return new Map(data.goals.map((g) => [g.id, goalProgress(g, data.objectives, data.milestones, inputs)]));
  }, [data, inputs]);
  const blocked = useMemo(() => (data && inputs ? findBlockedObjectives(data.goals, data.objectives, data.milestones, inputs) : []), [data, inputs]);

  if (!data) return null;
  const goals = data.goals.filter((g) => filter === 'all' || g.status === filter).sort((a, b) => b.importance - a.importance || a.title.localeCompare(b.title));
  const selected = data.goals.find((g) => g.id === selectedId) ?? goals[0];
  const select = (id: string) => {
    params.set('goal', id);
    setParams(params, { replace: true });
  };

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="04 · Objectives"
        title="Objectives"
        subtitle="Goals break into weighted objectives and milestones. Progress is computed from your actual records."
        actions={
          <Button variant="primary" size="sm" onClick={() => setGoalDialog({ open: true })}>
            <Plus /> Goal
          </Button>
        }
      />

      {blocked.length > 0 && (
        <Card className="mb-4 border-warning/30 bg-warning/5">
          <CardBody className="space-y-1.5 py-3">
            <div className="flex items-center gap-2 text-sm font-medium text-warning">
              <AlertTriangle className="size-4" /> {blocked.length} objective(s) cannot move forward
            </div>
            {blocked.map((b) => (
              <button key={b.objective.id} className="block w-full text-left text-[13px] text-muted hover:text-text" onClick={() => b.goal && select(b.goal.id)}>
                <span className="text-text">{b.objective.title}</span> {b.goal && <span className="text-faint">· {b.goal.title}</span>} — {b.reasons.join(' ')}
              </button>
            ))}
          </CardBody>
        </Card>
      )}

      {data.goals.length === 0 ? (
        <EmptyState icon={Target} title="No goals yet" action={<Button variant="primary" onClick={() => setGoalDialog({ open: true })}><Plus /> Create your first goal</Button>}>
          A goal is the outcome you want. Add objectives under it, then milestones that are measured by tasks, a metric, a skill or a grade.
        </EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(['active', 'paused', 'completed', 'abandoned', 'all'] as const).map((s) => (
                <Chip key={s} active={filter === s} onClick={() => setFilter(s)}>
                  {s[0].toUpperCase() + s.slice(1)}
                </Chip>
              ))}
            </div>
            {goals.length === 0 && <p className="px-1 text-sm text-muted">No {filter} goals.</p>}
            {goals.map((g) => {
              const p = progress.get(g.id);
              return (
                <button
                  key={g.id}
                  onClick={() => select(g.id)}
                  className={cn('flex w-full items-center gap-3 rounded-xl border border-line bg-surface p-3 text-left transition-colors hover:border-line-2', selected?.id === g.id && 'border-accent/50 bg-accent/5')}
                >
                  <Ring value={p?.value ?? null} size={44} stroke={4} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{g.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      <Badge tone={STATUS_TONE[g.status]}>{g.status}</Badge>
                      <span>{g.category}</span>
                      {g.targetDate && <span>· by {formatDate(g.targetDate, { month: 'short', day: 'numeric', year: 'numeric' })}</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          {selected && inputs && <GoalDetail key={selected.id} goal={selected} data={data} inputs={inputs} onEdit={() => setGoalDialog({ open: true, goal: selected })} />}
        </div>
      )}
      <GoalDialog open={goalDialog.open} goal={goalDialog.goal} projects={data.projects} skillTrees={data.skillTrees} onOpenChange={(o) => setGoalDialog({ open: o })} onCreated={select} />
    </div>
  );
}

type Data = NonNullable<ReturnType<typeof useObjectivesData>>;

function GoalDetail({ goal, data, inputs, onEdit }: { goal: Goal; data: Data; inputs: ProgressInputs; onEdit: () => void }) {
  const p = goalProgress(goal, data.objectives, data.milestones, inputs);
  const [objDialog, setObjDialog] = useState<{ open: boolean; objective?: Objective }>({ open: false });
  const [msDialog, setMsDialog] = useState<{ open: boolean; objectiveId?: string; milestone?: Milestone }>({ open: false });
  const [note, setNote] = useState('');
  const history = data.snapshots
    .filter((s) => s.entityType === 'goal' && s.entityId === goal.id)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({ date: s.date, value: s.value }));
  const linkedProjects = data.projects.filter((x) => goal.linkedProjectIds.includes(x.id) || x.goalId === goal.id);
  const linkedTrees = data.skillTrees.filter((x) => goal.linkedSkillTreeIds.includes(x.id));
  const directTasks = data.tasks.filter((t) => t.links.goalId === goal.id && !t.links.milestoneId && t.status !== 'done' && t.status !== 'cancelled');

  return (
    <div className="min-w-0 space-y-4">
      <Card glow>
        <CardBody className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <Ring value={p.value} size={84} stroke={7} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-semibold">{goal.title}</h2>
              <Badge tone={STATUS_TONE[goal.status]}>{goal.status}</Badge>
            </div>
            {goal.description && <p className="mt-1 text-sm text-muted">{goal.description}</p>}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <span>Category: {goal.category}</span>
              <span>Importance: {goal.importance}/5</span>
              {goal.targetDate && <span>Target: {formatDate(goal.targetDate, { month: 'long', day: 'numeric', year: 'numeric' })} ({relative(goal.targetDate)})</span>}
              {goal.completedAt && <span>Completed {formatDate(goal.completedAt)}</span>}
            </div>
            <p className="mt-2 text-xs text-faint">
              {p.value == null ? 'No measurable objectives yet, so progress is not shown.' : `Weighted mean of ${p.objectives.filter((o) => o.progress.value != null).length} objective(s) by weight.`}
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={onEdit}>
              <Pencil /> Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Delete goal"
              onClick={async () => {
                if (await confirmAction({ title: `Delete “${goal.title}”?`, body: 'Its objectives and milestones are deleted. Linked tasks stay but lose the link.', confirmLabel: 'Delete', danger: true })) await act(() => deleteGoal(goal.id), 'Goal deleted');
              }}
            >
              <Trash2 />
            </Button>
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold tracking-wide text-muted uppercase">Objectives</h3>
            <Button size="sm" onClick={() => setObjDialog({ open: true })}>
              <Plus /> Objective
            </Button>
          </div>
          {p.objectives.length === 0 && (
            <EmptyState compact icon={Flag} title="No objectives yet">
              Objectives are the parts of this goal. Each has a weight in the goal’s progress.
            </EmptyState>
          )}
          {p.objectives.map(({ objective: o, progress: op }) => (
            <Card key={o.id}>
              <CardBody className="space-y-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{o.title}</span>
                      <Badge tone={STATUS_TONE[o.status]}>{o.status}</Badge>
                      <span className="text-[11px] text-faint">weight {o.weight}</span>
                      {o.targetDate && <span className="text-[11px] text-faint">· by {formatDate(o.targetDate)}</span>}
                    </div>
                    {o.description && <p className="mt-0.5 text-[13px] text-muted">{o.description}</p>}
                  </div>
                  <span className="text-sm tabular-nums text-muted">{op.value == null ? '—' : `${Math.round(op.value)}%`}</span>
                  <Button size="iconSm" variant="ghost" aria-label="Edit objective" onClick={() => setObjDialog({ open: true, objective: o })}>
                    <Pencil />
                  </Button>
                </div>
                <Progress value={op.value} />
                <div className="space-y-2">
                  {op.milestones.map(({ milestone: m, progress: mp, blocked }) => (
                    <MilestoneRow key={m.id} m={m} mp={mp} blocked={blocked} data={data} goal={goal} onEdit={() => setMsDialog({ open: true, objectiveId: o.id, milestone: m })} />
                  ))}
                  <Button size="sm" variant="link" onClick={() => setMsDialog({ open: true, objectiveId: o.id })}>
                    <Plus /> Milestone
                  </Button>
                </div>
                <ReviewNotes notes={o.reviewNotes} onAdd={(text) => act(() => addReviewNote('objective', o.id, text), 'Review note added')} compact />
              </CardBody>
            </Card>
          ))}
          {directTasks.length > 0 && (
            <Card>
              <CardHeader title="Actions linked directly to this goal" icon={Link2} />
              <CardBody className="space-y-1">
                {directTasks.map((t) => (
                  <TaskRow key={t.id} task={t} compact />
                ))}
              </CardBody>
            </Card>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader title="Progress history" icon={TrendingUp} subtitle="One snapshot per day, recorded when progress is recomputed" />
            <CardBody>
              {history.length < 2 ? (
                <p className="text-[13px] text-muted">{history.length === 0 ? 'No snapshots yet.' : `One snapshot so far (${Math.round(history[0].value)}% on ${formatDate(history[0].date)}). A trend appears after a second day.`}</p>
              ) : (
                <div className="h-40" role="img" aria-label={`Goal progress from ${Math.round(history[0].value)}% to ${Math.round(history[history.length - 1].value)}%`}>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={history} margin={{ top: 6, right: 6, bottom: 0, left: -24 }}>
                      <defs>
                        <linearGradient id="goalFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.35} />
                          <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="var(--color-line)" strokeDasharray="0" vertical={false} />
                      <XAxis dataKey="date" tickFormatter={(d) => formatDate(d, { month: 'short', day: 'numeric' })} tick={{ fill: 'var(--color-faint)', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
                      <YAxis domain={[0, 100]} tick={{ fill: 'var(--color-faint)', fontSize: 10 }} axisLine={false} tickLine={false} ticks={[0, 50, 100]} />
                      <Tooltip contentStyle={{ background: 'var(--color-surface-2)', border: '1px solid var(--color-line)', borderRadius: 8, fontSize: 12 }} labelFormatter={(d) => formatDate(String(d))} formatter={(v) => [`${Math.round(Number(v))}%`, 'Progress']} />
                      <Area isAnimationActive={false} type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2} fill="url(#goalFill)" dot={false} activeDot={{ r: 4 }} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Linked" icon={Link2} />
            <CardBody className="space-y-2 text-[13px]">
              {linkedProjects.length === 0 && linkedTrees.length === 0 && <p className="text-muted">No linked projects or skill trees. Link them from Edit.</p>}
              {linkedProjects.map((x) => (
                <a key={x.id} href={`#/projects?project=${x.id}`} className="block text-muted hover:text-text">
                  Project · <span className="text-text">{x.title}</span>
                </a>
              ))}
              {linkedTrees.map((x) => (
                <a key={x.id} href={`#/skills?tree=${x.id}`} className="block text-muted hover:text-text">
                  Skill tree · <span className="text-text">{x.title}</span>
                </a>
              ))}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Review notes" icon={MessageSquarePlus} />
            <CardBody>
              <ReviewNotes notes={goal.reviewNotes} onAdd={(text) => act(() => addReviewNote('goal', goal.id, text), 'Review note added')} value={note} setValue={setNote} />
            </CardBody>
          </Card>
        </div>
      </div>

      <ObjectiveDialog open={objDialog.open} goalId={goal.id} objective={objDialog.objective} onOpenChange={(o) => setObjDialog({ open: o })} />
      <MilestoneDialog open={msDialog.open} objectiveId={msDialog.objectiveId} milestone={msDialog.milestone} data={data} goal={goal} onOpenChange={(o) => setMsDialog({ open: o })} />
    </div>
  );
}

function MilestoneRow({ m, mp, blocked, data, goal, onEdit }: { m: Milestone; mp: { value: number; done: boolean; basis: string }; blocked: boolean; data: Data; goal: Goal; onEdit: () => void }) {
  const openTask = useUI((s) => s.openTask);
  const [metric, setMetric] = useState('');
  const tasks = data.tasks.filter((t) => t.links.milestoneId === m.id && t.status !== 'cancelled');
  const deps = m.dependsOn.map((d) => data.milestones.find((x) => x.id === d)).filter(Boolean) as Milestone[];
  return (
    <div className={cn('rounded-lg border border-line/70 bg-bg/40 p-2.5', mp.done && 'opacity-80')}>
      <div className="flex items-start gap-2">
        {m.criteria.type === 'manual' ? (
          <button aria-label={mp.done ? 'Mark not done' : 'Mark done'} onClick={() => act(() => updateMilestone(m.id, { manualDone: !m.manualDone }))} className="mt-0.5 text-muted hover:text-accent">
            {mp.done ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4" />}
          </button>
        ) : mp.done ? (
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
        ) : blocked ? (
          <Lock className="mt-0.5 size-4 shrink-0 text-warning" />
        ) : (
          <Circle className="mt-0.5 size-4 shrink-0 text-faint" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn('text-[13px] font-medium', mp.done && 'line-through decoration-faint')}>{m.title}</span>
            <Badge tone="neutral">{m.criteria.type}</Badge>
            {blocked && <Badge tone="warning">waiting on {deps.filter((d) => !d.completedAt).map((d) => d.title).join(', ')}</Badge>}
            {m.dueDate && <span className="text-[11px] text-faint">due {formatDate(m.dueDate)}</span>}
          </div>
          <div className="mt-0.5 text-[11px] text-muted">{mp.basis}</div>
          {m.criteria.type === 'metric' && !mp.done && (
            <form
              className="mt-1.5 flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                const v = Number(metric);
                if (metric.trim() === '' || Number.isNaN(v)) return;
                void act(() => setMilestoneMetric(m.id, v), 'Metric updated').then(() => setMetric(''));
              }}
            >
              <Input className="h-7 w-28 text-xs" inputMode="decimal" placeholder={`New value (${m.criteria.unit})`} value={metric} onChange={(e) => setMetric(e.target.value)} aria-label="New metric value" />
              <Button size="sm" type="submit" className="h-7">
                Update
              </Button>
            </form>
          )}
          {tasks.length > 0 && (
            <div className="mt-1.5 space-y-0.5">
              {tasks.map((t) => (
                <TaskRow key={t.id} task={t} compact />
              ))}
            </div>
          )}
        </div>
        <span className="text-xs tabular-nums text-muted">{Math.round(mp.value)}%</span>
        <Button size="iconSm" variant="ghost" aria-label="Add action" title="Add an action for this milestone" onClick={() => openTask(null, { links: { goalId: goal.id, objectiveId: m.objectiveId, milestoneId: m.id }, category: goal.category })}>
          <Plus />
        </Button>
        <Button size="iconSm" variant="ghost" aria-label="Edit milestone" onClick={onEdit}>
          <Pencil />
        </Button>
      </div>
    </div>
  );
}

function ReviewNotes({ notes, onAdd, compact, value, setValue }: { notes: { id: string; at: string; text: string }[]; onAdd: (t: string) => Promise<unknown>; compact?: boolean; value?: string; setValue?: (v: string) => void }) {
  const [local, setLocal] = useState('');
  const text = value ?? local;
  const set = setValue ?? setLocal;
  const [open, setOpen] = useState(!compact);
  return (
    <div className="space-y-2">
      {notes
        .slice()
        .reverse()
        .slice(0, compact ? 2 : 20)
        .map((n) => (
          <div key={n.id} className="rounded-lg bg-bg/50 px-2.5 py-1.5 text-[13px]">
            <div className="text-[10px] text-faint">{formatDateTime(n.at)}</div>
            <div className="whitespace-pre-wrap">{n.text}</div>
          </div>
        ))}
      {!open ? (
        <Button size="sm" variant="link" onClick={() => setOpen(true)}>
          <MessageSquarePlus /> Review note
        </Button>
      ) : (
        <form
          className="space-y-1.5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim()) return;
            await onAdd(text.trim());
            set('');
          }}
        >
          <Textarea rows={2} value={text} onChange={(e) => set(e.target.value)} placeholder="What changed, what’s next, what’s in the way?" aria-label="Review note" />
          <Button size="sm" type="submit" disabled={!text.trim()}>
            Add note
          </Button>
        </form>
      )}
    </div>
  );
}

/* ------------------------------ Dialogs ------------------------------ */

function GoalDialog({ open, goal, projects, skillTrees, onOpenChange, onCreated }: { open: boolean; goal?: Goal; projects: Data['projects']; skillTrees: Data['skillTrees']; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={goal ? 'Edit goal' : 'New goal'}>
      {open && <GoalForm goal={goal} projects={projects} skillTrees={skillTrees} onDone={(id) => { onOpenChange(false); if (id) onCreated(id); }} />}
    </Dialog>
  );
}

function GoalForm({ goal, projects, skillTrees, onDone }: { goal?: Goal; projects: Data['projects']; skillTrees: Data['skillTrees']; onDone: (id?: string) => void }) {
  const [d, setD] = useState({
    title: goal?.title ?? '',
    description: goal?.description ?? '',
    category: goal?.category ?? 'Personal',
    status: goal?.status ?? ('active' as GoalStatus),
    targetDate: goal?.targetDate ?? '',
    importance: goal?.importance ?? 3,
    linkedProjectIds: goal?.linkedProjectIds ?? [],
    linkedSkillTreeIds: goal?.linkedSkillTreeIds ?? [],
  });
  const toggle = (key: 'linkedProjectIds' | 'linkedSkillTreeIds', id: string) => setD({ ...d, [key]: d[key].includes(id) ? d[key].filter((x) => x !== id) : [...d[key], id] });
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const payload = { ...d, targetDate: d.targetDate || null, importance: d.importance as Goal['importance'] };
        if (goal) {
          const ok = await act(() => updateGoal(goal.id, payload).then(() => true), 'Goal saved');
          if (ok) onDone();
        } else {
          const g = await act(() => createGoal(payload), 'Goal created');
          if (g) onDone(g.id);
        }
      }}
    >
      <Field label="Title">
        <Input autoFocus value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="e.g. Make the varsity team" />
      </Field>
      <Field label="Description">
        <Textarea rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category">
          <Input value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })} />
        </Field>
        <Field label="Status">
          <Select value={d.status} onChange={(e) => setD({ ...d, status: e.target.value as GoalStatus })}>
            {(['active', 'paused', 'completed', 'abandoned'] as const).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        <Field label="Target date">
          <Input type="date" value={d.targetDate ?? ''} onChange={(e) => setD({ ...d, targetDate: e.target.value })} />
        </Field>
        <Field label="Importance">
          <Select value={d.importance} onChange={(e) => setD({ ...d, importance: Number(e.target.value) as Goal['importance'] })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {(projects.length > 0 || skillTrees.length > 0) && (
        <Field label="Linked projects and skill trees">
          <div className="flex flex-wrap gap-1.5">
            {projects.map((p) => (
              <Chip key={p.id} active={d.linkedProjectIds.includes(p.id)} onClick={() => toggle('linkedProjectIds', p.id)}>
                {p.title}
              </Chip>
            ))}
            {skillTrees.map((t) => (
              <Chip key={t.id} active={d.linkedSkillTreeIds.includes(t.id)} onClick={() => toggle('linkedSkillTreeIds', t.id)}>
                {t.title}
              </Chip>
            ))}
          </div>
        </Field>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" onClick={() => onDone()}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={!d.title.trim()}>
          {goal ? 'Save' : 'Create goal'}
        </Button>
      </div>
    </form>
  );
}

function ObjectiveDialog({ open, goalId, objective, onOpenChange }: { open: boolean; goalId: string; objective?: Objective; onOpenChange: (o: boolean) => void }) {
  const [d, setD] = useState<{ title: string; description: string; weight: number; targetDate: string; status: GoalStatus }>({ title: '', description: '', weight: 1, targetDate: '', status: 'active' });
  const [lastKey, setLastKey] = useState<string | null>(null);
  const key = open ? (objective?.id ?? 'new') : null;
  if (key !== lastKey) {
    setLastKey(key);
    if (open) setD({ title: objective?.title ?? '', description: objective?.description ?? '', weight: objective?.weight ?? 1, targetDate: objective?.targetDate ?? '', status: objective?.status ?? 'active' });
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={objective ? 'Edit objective' : 'New objective'}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const payload = { ...d, targetDate: d.targetDate || null };
          const ok = objective ? await act(() => updateObjective(objective.id, payload).then(() => true), 'Objective saved') : await act(() => createObjective({ goalId, ...payload }).then(() => true), 'Objective added');
          if (ok) onOpenChange(false);
        }}
      >
        <Field label="Title">
          <Input autoFocus value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} />
        </Field>
        <Field label="Description">
          <Textarea rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Weight" hint="Relative share of the goal">
            <Input type="number" min={0} step={0.5} value={d.weight} onChange={(e) => setD({ ...d, weight: Number(e.target.value) })} />
          </Field>
          <Field label="Target date">
            <Input type="date" value={d.targetDate} onChange={(e) => setD({ ...d, targetDate: e.target.value })} />
          </Field>
          <Field label="Status">
            <Select value={d.status} onChange={(e) => setD({ ...d, status: e.target.value as GoalStatus })}>
              {(['active', 'paused', 'completed', 'abandoned'] as const).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="flex justify-between gap-2 pt-1">
          {objective ? (
            <Button
              variant="danger"
              size="sm"
              onClick={async () => {
                if (await confirmAction({ title: 'Delete this objective?', body: 'Its milestones are deleted too. Linked tasks keep existing.', confirmLabel: 'Delete', danger: true })) {
                  await act(() => deleteObjective(objective.id), 'Objective deleted');
                  onOpenChange(false);
                }
              }}
            >
              <Trash2 /> Delete
            </Button>
          ) : (
            <span />
          )}
          <Button variant="primary" type="submit" disabled={!d.title.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

type CriteriaType = CompletionCriteria['type'];

function MilestoneDialog({ open, objectiveId, milestone, data, goal, onOpenChange }: { open: boolean; objectiveId?: string; milestone?: Milestone; data: Data; goal: Goal; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={milestone ? 'Edit milestone' : 'New milestone'} description="Choose how completion is measured. Progress is then computed automatically.">
      {open && objectiveId && <MilestoneForm objectiveId={objectiveId} milestone={milestone} data={data} goal={goal} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function MilestoneForm({ objectiveId, milestone, data, goal, onDone }: { objectiveId: string; milestone?: Milestone; data: Data; goal: Goal; onDone: () => void }) {
  const c = milestone?.criteria;
  const [title, setTitle] = useState(milestone?.title ?? '');
  const [description, setDescription] = useState(milestone?.description ?? '');
  const [weight, setWeight] = useState(milestone?.weight ?? 1);
  const [dueDate, setDueDate] = useState(milestone?.dueDate ?? '');
  const [type, setType] = useState<CriteriaType>(c?.type ?? 'tasks');
  const [unit, setUnit] = useState(c?.type === 'metric' ? c.unit : '');
  const [startValue, setStartValue] = useState(c?.type === 'metric' ? c.startValue : 0);
  const [targetValue, setTargetValue] = useState(c?.type === 'metric' ? c.targetValue : 10);
  const [currentValue, setCurrentValue] = useState(c?.type === 'metric' ? c.currentValue : 0);
  const [skillNodeId, setSkillNodeId] = useState(c?.type === 'skill' ? c.skillNodeId : (data.skillNodes[0]?.id ?? ''));
  const [targetState, setTargetState] = useState<SkillState>(c?.type === 'skill' ? c.targetState : 'mastered');
  const [recordId, setRecordId] = useState(c?.type === 'academic' ? c.academicRecordId : (data.academicRecords[0]?.id ?? ''));
  const [targetPercent, setTargetPercent] = useState(c?.type === 'academic' ? c.targetPercent : 80);
  const [dependsOn, setDependsOn] = useState<string[]>(milestone?.dependsOn ?? []);

  const goalObjectiveIds = new Set(data.objectives.filter((o) => o.goalId === goal.id).map((o) => o.id));
  const candidates = data.milestones.filter((m) => goalObjectiveIds.has(m.objectiveId) && m.id !== milestone?.id);
  const treeTitle = (treeId: string) => data.skillTrees.find((t) => t.id === treeId)?.title ?? '';

  const build = (): CompletionCriteria | string => {
    switch (type) {
      case 'manual':
        return { type: 'manual' };
      case 'tasks':
        return { type: 'tasks' };
      case 'metric':
        if (targetValue === startValue) return 'Target must differ from the starting value.';
        return { type: 'metric', unit, startValue, targetValue, currentValue };
      case 'skill':
        if (!skillNodeId) return 'Choose a skill.';
        return { type: 'skill', skillNodeId, targetState };
      case 'academic':
        if (!recordId) return 'Choose an academic record.';
        return { type: 'academic', academicRecordId: recordId, targetPercent };
    }
  };

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const criteria = build();
        if (typeof criteria === 'string') {
          useUI.getState().toast({ title: criteria, tone: 'error' });
          return;
        }
        const payload = { title, description, weight, dueDate: dueDate || null, criteria, dependsOn };
        const ok = milestone ? await act(() => updateMilestone(milestone.id, payload).then(() => true), 'Milestone saved') : await act(() => createMilestone({ objectiveId, ...payload }).then(() => true), 'Milestone added');
        if (ok) onDone();
      }}
    >
      <Field label="Title">
        <Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Description">
        <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Weight">
          <Input type="number" min={0} step={0.5} value={weight} onChange={(e) => setWeight(Number(e.target.value))} />
        </Field>
        <Field label="Due date">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
      <Field label="Completion is measured by">
        <Select value={type} onChange={(e) => setType(e.target.value as CriteriaType)}>
          <option value="tasks">Linked actions (all done)</option>
          <option value="metric">A number reaching a target</option>
          <option value="skill">A skill reaching a state</option>
          <option value="academic">A grade reaching a percentage</option>
          <option value="manual">Marking it done myself</option>
        </Select>
      </Field>
      {type === 'metric' && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Unit">
            <Input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="e.g. %" />
          </Field>
          <Field label="Start">
            <Input type="number" value={startValue} onChange={(e) => setStartValue(Number(e.target.value))} />
          </Field>
          <Field label="Target">
            <Input type="number" value={targetValue} onChange={(e) => setTargetValue(Number(e.target.value))} />
          </Field>
          <Field label="Current">
            <Input type="number" value={currentValue} onChange={(e) => setCurrentValue(Number(e.target.value))} />
          </Field>
        </div>
      )}
      {type === 'skill' &&
        (data.skillNodes.length === 0 ? (
          <p className="text-[13px] text-warning">No skills exist yet. Create a skill tree first.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Skill">
              <Select value={skillNodeId} onChange={(e) => setSkillNodeId(e.target.value)}>
                {data.skillNodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title} ({treeTitle(n.treeId)})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Target state">
              <Select value={targetState} onChange={(e) => setTargetState(e.target.value as SkillState)}>
                {SKILL_STATES.filter((s) => s !== 'locked').map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
          </div>
        ))}
      {type === 'academic' &&
        (data.academicRecords.length === 0 ? (
          <p className="text-[13px] text-warning">No academic records exist yet. Add one in Academics first.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Record">
              <Select value={recordId} onChange={(e) => setRecordId(e.target.value)}>
                {data.academicRecords.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Target %">
              <Input type="number" min={1} max={100} value={targetPercent} onChange={(e) => setTargetPercent(Number(e.target.value))} />
            </Field>
          </div>
        ))}
      {type === 'tasks' && <p className="text-[12px] text-muted">Add actions with the + button on the milestone. Progress is the share of linked actions completed.</p>}
      {candidates.length > 0 && (
        <Field label="Must come after" hint="Prerequisite milestones in this goal. Circular chains are rejected.">
          <div className="flex flex-wrap gap-1.5">
            {candidates.map((m) => (
              <Chip key={m.id} active={dependsOn.includes(m.id)} onClick={() => setDependsOn(dependsOn.includes(m.id) ? dependsOn.filter((x) => x !== m.id) : [...dependsOn, m.id])}>
                {m.title}
              </Chip>
            ))}
          </div>
        </Field>
      )}
      <div className="flex justify-between gap-2 pt-1">
        {milestone ? (
          <Button
            variant="danger"
            size="sm"
            onClick={async () => {
              if (await confirmAction({ title: 'Delete this milestone?', body: 'Linked tasks keep existing but lose the link.', confirmLabel: 'Delete', danger: true })) {
                await act(() => deleteMilestone(milestone.id), 'Milestone deleted');
                onDone();
              }
            }}
          >
            <Trash2 /> Delete
          </Button>
        ) : (
          <span />
        )}
        <Button variant="primary" type="submit" disabled={!title.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}
