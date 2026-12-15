import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowLeft, Bug, CalendarRange, Clock, FileText, FolderKanban, History, Layers, ListChecks, Lock, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { db } from '@/db/db';
import type { Project, ProjectItem, ProjectItemStatus, ProjectItemType, ProjectPhase, ProjectStatus, Task, TaskStatus } from '@/db/types';
import { projectItemBlocked, isTaskBlocked } from '@/core/engines/goal';
import { createNote, createProject, createProjectItem, createTask, deleteProject, deleteProjectItem, updateProject, updateProjectItem, updateTask } from '@/db/repo';
import { act, useUI } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { requestComplete, TaskCheck } from '@/components/task-editor';
import { Badge, Button, Card, CardBody, CardHeader, Chip, Dialog, EmptyState, Field, Input, PageHeader, Progress, Select, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';
import { uid } from '@/lib/id';
import { DAY, formatDate, formatDateTime, formatDuration, relative } from '@/lib/time';

const STATUS_TONE: Record<ProjectStatus, 'accent' | 'warning' | 'success' | 'neutral' | 'violet'> = { planning: 'violet', active: 'accent', paused: 'warning', completed: 'success', archived: 'neutral' };
const INACTIVE_DAYS = 7;

function useProjectData() {
  return useLiveQuery(async () => {
    const [projects, items, tasks, notes, goals, logs] = await Promise.all([
      db.projects.toArray(),
      db.projectItems.toArray(),
      db.tasks.toArray(),
      db.notes.toArray(),
      db.goals.toArray(),
      db.activityLogs.where('module').equals('projects').reverse().sortBy('at'),
    ]);
    return { projects, items, tasks, notes, goals, logs };
  });
}
type Data = NonNullable<ReturnType<typeof useProjectData>>;

export function projectStats(p: Project, data: Pick<Data, 'items' | 'tasks' | 'projects'>, now = Date.now()) {
  const tasks = data.tasks.filter((t) => t.links.projectId === p.id && t.status !== 'cancelled');
  const items = data.items.filter((i) => i.projectId === p.id && i.status !== 'wont_do');
  const features = items.filter((i) => i.type === 'feature');
  const total = tasks.length + features.length;
  const done = tasks.filter((t) => t.status === 'done').length + features.filter((i) => i.status === 'done').length;
  const openBugs = items.filter((i) => i.type === 'bug' && i.status !== 'done').length;
  const inactiveDays = Math.floor((now - new Date(p.lastActivityAt).getTime()) / DAY);
  const blockedBy = p.dependsOn.map((d) => data.projects.find((x) => x.id === d)).filter((x): x is Project => !!x && x.status !== 'completed' && x.status !== 'archived');
  return { tasks, items, total, done, progress: total ? (done / total) * 100 : null, openBugs, inactiveDays, inactive: p.status === 'active' && inactiveDays >= INACTIVE_DAYS, blockedBy };
}

export function Projects() {
  const data = useProjectData();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<{ open: boolean; project?: Project }>({ open: false });
  const [filter, setFilter] = useState<'current' | ProjectStatus | 'all'>('current');
  if (!data) return null;
  const selected = data.projects.find((p) => p.id === params.get('project'));
  const open = (id: string | null) => {
    if (id) params.set('project', id);
    else params.delete('project');
    setParams(params);
  };

  if (selected) return <ProjectDetail key={selected.id} project={selected} data={data} onBack={() => open(null)} onEdit={() => setDialog({ open: true, project: selected })} dialog={<ProjectDialog open={dialog.open} project={dialog.project} data={data} onOpenChange={(o) => setDialog({ open: o })} onCreated={open} />} />;

  const list = data.projects
    .filter((p) => (filter === 'all' ? true : filter === 'current' ? p.status === 'active' || p.status === 'planning' || p.status === 'paused' : p.status === filter))
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="06 · Projects"
        title="Projects"
        subtitle="Boards, roadmaps, features, bugs and backlog. Project tasks are the same tasks you schedule in the Planner."
        actions={
          <Button variant="primary" size="sm" onClick={() => setDialog({ open: true })}>
            <Plus /> Project
          </Button>
        }
      />
      {data.projects.length === 0 ? (
        <EmptyState icon={FolderKanban} title="No projects yet" action={<Button variant="primary" onClick={() => setDialog({ open: true })}><Plus /> Create a project</Button>}>
          A project groups tasks, features, bugs and phases. Its tasks appear in the Planner and Core like any other task.
        </EmptyState>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {(['current', 'planning', 'active', 'paused', 'completed', 'archived', 'all'] as const).map((s) => (
              <Chip key={s} active={filter === s} onClick={() => setFilter(s)}>
                {s[0].toUpperCase() + s.slice(1)}
              </Chip>
            ))}
          </div>
          {list.length === 0 && <p className="text-sm text-muted">No projects match this filter.</p>}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((p) => {
              const s = projectStats(p, data);
              return (
                <button key={p.id} onClick={() => open(p.id)} className="group min-w-0 rounded-2xl border border-line bg-surface p-4 text-left transition-colors hover:border-line-2">
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{p.title}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                        <Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge>
                        {p.deadline && <span>due {formatDate(p.deadline)}</span>}
                      </div>
                    </div>
                    <span className="text-sm tabular-nums text-muted">{s.progress == null ? '—' : `${Math.round(s.progress)}%`}</span>
                  </div>
                  {p.description && <p className="mt-2 line-clamp-2 text-[13px] text-muted">{p.description}</p>}
                  <Progress className="mt-3" value={s.progress} />
                  <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                    <span>{s.done}/{s.total} done</span>
                    {s.openBugs > 0 && <span className="text-warning">{s.openBugs} open bug(s)</span>}
                    {s.blockedBy.length > 0 && <span className="flex items-center gap-1 text-warning"><Lock className="size-3" /> waits on {s.blockedBy.map((b) => b.title).join(', ')}</span>}
                    <span className={cn(s.inactive && 'text-warning')}>{s.inactive ? `No activity for ${s.inactiveDays} days` : `Active ${relative(p.lastActivityAt)}`}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
      <ProjectDialog open={dialog.open} project={dialog.project} data={data} onOpenChange={(o) => setDialog({ open: o })} onCreated={open} />
    </div>
  );
}

function ProjectDetail({ project: p, data, onBack, onEdit, dialog }: { project: Project; data: Data; onBack: () => void; onEdit: () => void; dialog: React.ReactNode }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'board';
  const s = projectStats(p, data);
  const goal = data.goals.find((g) => g.id === p.goalId);
  return (
    <div className="animate-fade-in">
      <button onClick={onBack} className="mb-3 flex items-center gap-1.5 text-[13px] text-muted hover:text-text">
        <ArrowLeft className="size-3.5" /> All projects
      </button>
      <Card glow className="mb-4">
        <CardBody className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <span className="mt-2 size-3 shrink-0 rounded-full" style={{ background: p.color }} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-2xl font-semibold">{p.title}</h1>
              <Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge>
            </div>
            {p.description && <p className="mt-1 text-sm text-muted">{p.description}</p>}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <span>{p.category}</span>
              {p.deadline && <span>Deadline {formatDate(p.deadline, { month: 'long', day: 'numeric', year: 'numeric' })} ({relative(p.deadline)})</span>}
              {goal && <a className="text-accent hover:underline" href={`#/objectives?goal=${goal.id}`}>Goal: {goal.title}</a>}
              <span className={cn(s.inactive && 'text-warning')}>Last activity {relative(p.lastActivityAt)}</span>
            </div>
            {s.blockedBy.length > 0 && (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-warning">
                <AlertTriangle className="size-3.5" /> Depends on unfinished project(s): {s.blockedBy.map((b) => b.title).join(', ')}
              </div>
            )}
          </div>
          <div className="w-full sm:w-48">
            <div className="mb-1 flex justify-between text-xs text-muted">
              <span>Progress</span>
              <span>{s.progress == null ? 'nothing to measure' : `${s.done}/${s.total}`}</span>
            </div>
            <Progress value={s.progress} />
            <div className="mt-3 flex justify-end gap-1.5">
              <Button size="sm" onClick={onEdit}>
                <Pencil /> Edit
              </Button>
              <Button
                size="iconSm"
                variant="ghost"
                aria-label="Delete project"
                onClick={async () => {
                  if (await confirmAction({ title: `Delete “${p.title}”?`, body: 'Features, bugs and backlog items are deleted. Its tasks are kept and unlinked.', confirmLabel: 'Delete project', danger: true })) {
                    await act(() => deleteProject(p.id), 'Project deleted');
                    onBack();
                  }
                }}
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>
      <Tabs value={tab} onValueChange={(v) => { params.set('tab', v); setParams(params, { replace: true }); }}>
        <TabsList className="mb-4">
          <TabsTrigger value="board"><ListChecks /> Board</TabsTrigger>
          <TabsTrigger value="roadmap"><CalendarRange /> Roadmap</TabsTrigger>
          <TabsTrigger value="features"><Sparkles /> Features</TabsTrigger>
          <TabsTrigger value="bugs"><Bug /> Bugs {s.openBugs > 0 && <Badge tone="warning">{s.openBugs}</Badge>}</TabsTrigger>
          <TabsTrigger value="backlog"><Layers /> Backlog</TabsTrigger>
          <TabsTrigger value="notes"><FileText /> Notes</TabsTrigger>
          <TabsTrigger value="activity"><History /> Activity</TabsTrigger>
        </TabsList>
        <TabsContent value="board"><Board project={p} data={data} /></TabsContent>
        <TabsContent value="roadmap"><Roadmap project={p} data={data} /></TabsContent>
        <TabsContent value="features"><Items project={p} data={data} type="feature" /></TabsContent>
        <TabsContent value="bugs"><Items project={p} data={data} type="bug" /></TabsContent>
        <TabsContent value="backlog"><Items project={p} data={data} type="backlog" /></TabsContent>
        <TabsContent value="notes"><ProjectNotes project={p} data={data} /></TabsContent>
        <TabsContent value="activity"><Activity project={p} data={data} /></TabsContent>
      </Tabs>
      {dialog}
    </div>
  );
}

/* ------------------------------- Board ------------------------------- */

const COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: 'todo', label: 'To do' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'done', label: 'Done' },
];

function Board({ project: p, data }: { project: Project; data: Data }) {
  const openTask = useUI((s) => s.openTask);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const byId = useMemo(() => new Map(data.tasks.map((t) => [t.id, t])), [data.tasks]);
  const tasks = data.tasks.filter((t) => t.links.projectId === p.id && t.status !== 'cancelled');
  const inbox = tasks.filter((t) => t.status === 'inbox');
  const move = (t: Task, status: TaskStatus) => {
    if (t.status === status) return;
    if (status === 'done') {
      // Completion goes through the completion dialog so actual time is recorded.
      requestComplete(t);
      return;
    }
    void act(() => updateTask(t.id, { status, completedAt: null }));
  };
  return (
    <div>
      <div className="mb-3 flex justify-between gap-2">
        <p className="text-[13px] text-muted">Drag cards between columns, or use the arrows. Moving to Done asks for the actual time so estimates can learn.</p>
        <Button size="sm" variant="primary" onClick={() => openTask(null, { links: { projectId: p.id }, category: p.category, status: 'todo' })}>
          <Plus /> Task
        </Button>
      </div>
      {inbox.length > 0 && <p className="mb-2 text-xs text-muted">{inbox.length} task(s) still in the inbox are shown under To do.</p>}
      <div className="grid gap-3 md:grid-cols-3">
        {COLUMNS.map((col) => {
          const items = tasks.filter((t) => t.status === col.status || (col.status === 'todo' && t.status === 'inbox'));
          return (
            <div
              key={col.status}
              onDragOver={(e) => { e.preventDefault(); setOver(col.status); }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const t = dragging ? byId.get(dragging) : null;
                if (t) move(t, col.status);
                setDragging(null);
              }}
              className={cn('min-h-40 rounded-2xl border border-line bg-[#0c111a] p-2.5 transition-colors', over === col.status && 'border-accent/50 bg-accent/5')}
            >
              <div className="mb-2 flex items-center justify-between px-1 text-xs font-semibold tracking-wide text-muted uppercase">
                {col.label} <span className="text-faint">{items.length}</span>
              </div>
              <div className="space-y-2">
                {items.map((t) => {
                  const blocked = isTaskBlocked(t, byId);
                  const idx = COLUMNS.findIndex((c) => c.status === (t.status === 'inbox' ? 'todo' : t.status));
                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={() => setDragging(t.id)}
                      onDragEnd={() => setDragging(null)}
                      className={cn('cursor-grab rounded-xl border border-line bg-surface p-2.5 active:cursor-grabbing', dragging === t.id && 'opacity-50')}
                    >
                      <div className="flex items-start gap-2">
                        <TaskCheck task={t} />
                        <button className="min-w-0 flex-1 text-left text-[13px] leading-snug hover:text-accent" onClick={() => openTask(t.id)}>
                          {t.title}
                        </button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6 text-[11px] text-muted">
                        {blocked && <Badge tone="warning"><Lock className="size-3" /> blocked</Badge>}
                        {t.estimateMinutes != null && <span><Clock className="inline size-3" /> {formatDuration(t.estimateMinutes)}</span>}
                        {t.deadline && <span>due {formatDate(t.deadline)}</span>}
                        {t.links.projectItemId && <span>· {data.items.find((i) => i.id === t.links.projectItemId)?.title}</span>}
                        <span className="ml-auto flex gap-0.5">
                          <button aria-label="Move left" disabled={idx <= 0} className="rounded px-1 hover:bg-surface-2 disabled:opacity-30" onClick={() => move(t, COLUMNS[idx - 1].status)}>‹</button>
                          <button aria-label="Move right" disabled={idx >= COLUMNS.length - 1} className="rounded px-1 hover:bg-surface-2 disabled:opacity-30" onClick={() => move(t, COLUMNS[idx + 1].status)}>›</button>
                        </span>
                      </div>
                    </div>
                  );
                })}
                {items.length === 0 && <p className="px-1 py-4 text-center text-xs text-faint">Nothing here</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------ Roadmap ------------------------------ */

function Roadmap({ project: p, data }: { project: Project; data: Data }) {
  const [name, setName] = useState('');
  const save = (phases: ProjectPhase[]) => act(() => updateProject(p.id, { phases }));
  const items = data.items.filter((i) => i.projectId === p.id);
  const dated = p.phases.filter((ph) => ph.start && ph.end);
  const min = dated.length ? Math.min(...dated.map((ph) => new Date(ph.start!).getTime())) : 0;
  const max = dated.length ? Math.max(...dated.map((ph) => new Date(ph.end!).getTime())) : 0;
  const span = Math.max(DAY, max - min);
  const today = Date.now();
  return (
    <div className="space-y-4">
      {dated.length > 0 && (
        <Card>
          <CardHeader title="Timeline" icon={CalendarRange} subtitle={`${formatDate(new Date(min))} – ${formatDate(new Date(max))}`} />
          <CardBody className="space-y-2">
            {p.phases.map((ph) =>
              ph.start && ph.end ? (
                <div key={ph.id} className="flex items-center gap-3">
                  <div className="w-32 shrink-0 truncate text-[12px]">{ph.name}</div>
                  <div className="relative h-6 flex-1 rounded-md bg-bg/60">
                    <div
                      className={cn('absolute inset-y-0 rounded-md border', ph.status === 'done' ? 'border-success/50 bg-success/20' : ph.status === 'active' ? 'border-accent/60 bg-accent/25' : 'border-line-2 bg-surface-2')}
                      style={{ left: `${((new Date(ph.start).getTime() - min) / span) * 100}%`, width: `${Math.max(2, ((new Date(ph.end).getTime() - new Date(ph.start).getTime() + DAY) / (span + DAY)) * 100)}%` }}
                      title={`${ph.name}: ${formatDate(ph.start)} – ${formatDate(ph.end)}`}
                    />
                    {today >= min && today <= max + DAY && <div className="absolute inset-y-[-3px] w-px bg-danger" style={{ left: `${((today - min) / span) * 100}%` }} />}
                  </div>
                </div>
              ) : null,
            )}
          </CardBody>
        </Card>
      )}
      <Card>
        <CardHeader title="Phases" icon={Layers} subtitle="Ordered stages of the project. Features can be assigned to a phase." />
        <CardBody className="space-y-2">
          {p.phases.length === 0 && <p className="text-[13px] text-muted">No phases yet.</p>}
          {p.phases.map((ph, i) => {
            const phItems = items.filter((x) => x.phaseId === ph.id);
            return (
              <div key={ph.id} className="rounded-xl border border-line/70 bg-bg/40 p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Input className="h-8 min-w-40 flex-1" defaultValue={ph.name} aria-label="Phase name" onBlur={(e) => e.target.value.trim() && e.target.value !== ph.name && void save(p.phases.map((x) => (x.id === ph.id ? { ...x, name: e.target.value.trim() } : x)))} />
                  <Select className="h-8 w-32" value={ph.status} aria-label="Phase status" onChange={(e) => void save(p.phases.map((x) => (x.id === ph.id ? { ...x, status: e.target.value as ProjectPhase['status'] } : x)))}>
                    <option value="pending">Pending</option>
                    <option value="active">Active</option>
                    <option value="done">Done</option>
                  </Select>
                  <Input className="h-8 w-36" type="date" value={ph.start ?? ''} aria-label="Phase start" onChange={(e) => void save(p.phases.map((x) => (x.id === ph.id ? { ...x, start: e.target.value || null } : x)))} />
                  <Input className="h-8 w-36" type="date" value={ph.end ?? ''} aria-label="Phase end" onChange={(e) => {
                    if (e.target.value && ph.start && e.target.value < ph.start) { useUI.getState().toast({ title: 'A phase cannot end before it starts', tone: 'error' }); return; }
                    void save(p.phases.map((x) => (x.id === ph.id ? { ...x, end: e.target.value || null } : x)));
                  }} />
                  <div className="flex">
                    <Button size="iconSm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => { const a = [...p.phases]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; void save(a); }}>↑</Button>
                    <Button size="iconSm" variant="ghost" aria-label="Move down" disabled={i === p.phases.length - 1} onClick={() => { const a = [...p.phases]; [a[i + 1], a[i]] = [a[i], a[i + 1]]; void save(a); }}>↓</Button>
                    <Button size="iconSm" variant="ghost" aria-label="Delete phase" onClick={async () => {
                      if (await confirmAction({ title: `Delete phase “${ph.name}”?`, body: phItems.length ? `${phItems.length} item(s) will become unassigned.` : undefined, confirmLabel: 'Delete', danger: true })) {
                        for (const it of phItems) await updateProjectItem(it.id, { phaseId: null });
                        await save(p.phases.filter((x) => x.id !== ph.id));
                      }
                    }}><Trash2 /></Button>
                  </div>
                </div>
                {phItems.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                    {phItems.map((it) => <Badge key={it.id} tone={it.status === 'done' ? 'success' : 'neutral'}>{it.type}: {it.title}</Badge>)}
                  </div>
                )}
              </div>
            );
          })}
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; void save([...p.phases, { id: uid(), name: name.trim(), status: 'pending', start: null, end: null }]).then(() => setName('')); }}>
            <Input className="h-8" placeholder="New phase, e.g. Prototype" value={name} onChange={(e) => setName(e.target.value)} aria-label="New phase" />
            <Button size="sm" type="submit" disabled={!name.trim()}><Plus /> Phase</Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}

/* -------------------------- Features / bugs -------------------------- */

const ITEM_STATUS: { v: ProjectItemStatus; label: string }[] = [
  { v: 'open', label: 'Open' },
  { v: 'in_progress', label: 'In progress' },
  { v: 'done', label: 'Done' },
  { v: 'wont_do', label: 'Won’t do' },
];
const TYPE_LABEL: Record<ProjectItemType, string> = { feature: 'feature', bug: 'bug', backlog: 'backlog item' };

function Items({ project: p, data, type }: { project: Project; data: Data; type: ProjectItemType }) {
  const [dialog, setDialog] = useState<{ open: boolean; item?: ProjectItem }>({ open: false });
  const [showClosed, setShowClosed] = useState(false);
  const all = data.items.filter((i) => i.projectId === p.id);
  const map = new Map(all.map((i) => [i.id, i]));
  const items = all
    .filter((i) => i.type === type && (showClosed || (i.status !== 'done' && i.status !== 'wont_do')))
    .sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));
  const closed = all.filter((i) => i.type === type && (i.status === 'done' || i.status === 'wont_do')).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Chip active={showClosed} onClick={() => setShowClosed(!showClosed)}>Show closed ({closed})</Chip>
        <Button size="sm" variant="primary" onClick={() => setDialog({ open: true })}><Plus /> {TYPE_LABEL[type][0].toUpperCase() + TYPE_LABEL[type].slice(1)}</Button>
      </div>
      {items.length === 0 && <EmptyState compact icon={type === 'bug' ? Bug : type === 'feature' ? Sparkles : Layers} title={`No ${showClosed ? '' : 'open '}${TYPE_LABEL[type]}s`} />}
      {items.map((it) => {
        const blocked = projectItemBlocked(it, map);
        const linked = data.tasks.filter((t) => t.links.projectItemId === it.id && t.status !== 'cancelled');
        const phase = p.phases.find((ph) => ph.id === it.phaseId);
        return (
          <Card key={it.id}>
            <CardBody className="space-y-2 py-3">
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={cn('font-medium', it.status === 'done' && 'line-through decoration-faint')}>{it.title}</span>
                    <Badge tone="neutral">P{it.priority}</Badge>
                    {it.severity && <Badge tone={it.severity === 'critical' || it.severity === 'high' ? 'danger' : 'warning'}>{it.severity}</Badge>}
                    {phase && <Badge tone="violet">{phase.name}</Badge>}
                    {blocked && <Badge tone="warning"><Lock className="size-3" /> waits on {it.dependsOn.map((d) => map.get(d)?.title).filter(Boolean).join(', ')}</Badge>}
                  </div>
                  {it.description && <p className="mt-0.5 text-[13px] whitespace-pre-wrap text-muted">{it.description}</p>}
                </div>
                <Select className="h-8 w-36" value={it.status} aria-label="Status" onChange={(e) => void act(() => updateProjectItem(it.id, { status: e.target.value as ProjectItemStatus }))}>
                  {ITEM_STATUS.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
                </Select>
                <Button size="iconSm" variant="ghost" aria-label="Edit" onClick={() => setDialog({ open: true, item: it })}><Pencil /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                {linked.map((t) => (
                  <span key={t.id} className="flex items-center gap-1.5 rounded-lg border border-line/70 px-2 py-0.5">
                    <TaskCheck task={t} /> <button className="hover:text-accent" onClick={() => useUI.getState().openTask(t.id)}>{t.title}</button>
                  </span>
                ))}
                <Button
                  size="sm"
                  variant="link"
                  className="h-auto p-0 text-[12px]"
                  onClick={async () => {
                    const t = await act(
                      () => createTask({ title: it.type === 'bug' ? `Fix: ${it.title}` : it.title, kind: it.type === 'bug' ? 'bug' : 'feature', category: p.category, importance: it.priority, status: 'todo', links: { projectId: p.id, projectItemId: it.id } }),
                      'Task created and linked',
                    );
                    if (t) useUI.getState().openTask(t.id);
                  }}
                >
                  <Plus /> Make it a task
                </Button>
              </div>
            </CardBody>
          </Card>
        );
      })}
      <ItemDialog open={dialog.open} item={dialog.item} type={type} project={p} all={all} onOpenChange={(o) => setDialog({ open: o })} />
    </div>
  );
}

function ItemDialog({ open, item, type, project, all, onOpenChange }: { open: boolean; item?: ProjectItem; type: ProjectItemType; project: Project; all: ProjectItem[]; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={item ? `Edit ${TYPE_LABEL[item.type]}` : `New ${TYPE_LABEL[type]}`}>
      {open && <ItemForm item={item} type={item?.type ?? type} project={project} all={all} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function ItemForm({ item, type, project, all, onDone }: { item?: ProjectItem; type: ProjectItemType; project: Project; all: ProjectItem[]; onDone: () => void }) {
  const [d, setD] = useState({
    title: item?.title ?? '',
    description: item?.description ?? '',
    priority: item?.priority ?? 3,
    severity: item?.severity ?? (type === 'bug' ? 'medium' : null),
    phaseId: item?.phaseId ?? null,
    dependsOn: item?.dependsOn ?? [],
    type: item?.type ?? type,
  });
  const others = all.filter((x) => x.id !== item?.id && x.status !== 'wont_do');
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const payload = { ...d, priority: d.priority as ProjectItem['priority'] };
        const ok = item ? await act(() => updateProjectItem(item.id, payload).then(() => true), 'Saved') : await act(() => createProjectItem({ projectId: project.id, ...payload }).then(() => true), 'Added');
        if (ok) onDone();
      }}
    >
      <Field label="Title"><Input autoFocus value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>
      <Field label="Description"><Textarea rows={3} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder={type === 'bug' ? 'Steps to reproduce, expected and actual result' : ''} /></Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Type">
          <Select value={d.type} onChange={(e) => setD({ ...d, type: e.target.value as ProjectItemType, severity: e.target.value === 'bug' ? (d.severity ?? 'medium') : null })}>
            <option value="feature">Feature</option>
            <option value="bug">Bug</option>
            <option value="backlog">Backlog</option>
          </Select>
        </Field>
        <Field label="Priority">
          <Select value={d.priority} onChange={(e) => setD({ ...d, priority: Number(e.target.value) as ProjectItem['priority'] })}>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
        {d.type === 'bug' && (
          <Field label="Severity">
            <Select value={d.severity ?? 'medium'} onChange={(e) => setD({ ...d, severity: e.target.value as ProjectItem['severity'] })}>
              {(['low', 'medium', 'high', 'critical'] as const).map((s) => <option key={s}>{s}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Phase">
          <Select value={d.phaseId ?? ''} onChange={(e) => setD({ ...d, phaseId: e.target.value || null })}>
            <option value="">None</option>
            {project.phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.name}</option>)}
          </Select>
        </Field>
      </div>
      {others.length > 0 && (
        <Field label="Depends on" hint="Circular dependencies are rejected.">
          <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
            {others.map((o) => (
              <Chip key={o.id} active={d.dependsOn.includes(o.id)} onClick={() => setD({ ...d, dependsOn: d.dependsOn.includes(o.id) ? d.dependsOn.filter((x) => x !== o.id) : [...d.dependsOn, o.id] })}>
                {o.title}
              </Chip>
            ))}
          </div>
        </Field>
      )}
      <div className="flex justify-between pt-1">
        {item ? (
          <Button variant="danger" size="sm" onClick={async () => { if (await confirmAction({ title: `Delete “${item.title}”?`, body: 'Linked tasks are kept.', confirmLabel: 'Delete', danger: true })) { await act(() => deleteProjectItem(item.id), 'Deleted'); onDone(); } }}>
            <Trash2 /> Delete
          </Button>
        ) : <span />}
        <Button variant="primary" type="submit" disabled={!d.title.trim()}>Save</Button>
      </div>
    </form>
  );
}

/* ------------------------------ Notes ------------------------------ */

function ProjectNotes({ project: p, data }: { project: Project; data: Data }) {
  const navigate = useNavigate();
  const notes = data.notes.filter((n) => !n.archived && n.refs.some((r) => r.type === 'project' && r.id === p.id));
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button size="sm" variant="primary" onClick={async () => { const n = await act(() => createNote({ title: `${p.title} notes`, folder: 'Projects', refs: [{ type: 'project', id: p.id }] })); if (n) navigate(`/knowledge/${n.id}`); }}>
          <Plus /> Linked note
        </Button>
      </div>
      {notes.length === 0 ? (
        <EmptyState compact icon={FileText} title="No linked notes">Notes that reference this project appear here.</EmptyState>
      ) : (
        notes.map((n) => (
          <a key={n.id} href={`#/knowledge/${n.id}`} className="block rounded-xl border border-line bg-surface p-3 hover:border-line-2">
            <div className="font-medium">{n.title}</div>
            <div className="mt-0.5 line-clamp-2 text-[13px] text-muted">{n.body.replace(/[#*_`>[\]]/g, '').slice(0, 220) || 'Empty note'}</div>
            <div className="mt-1 text-[11px] text-faint">Updated {relative(n.updatedAt)}</div>
          </a>
        ))
      )}
    </div>
  );
}

/* ----------------------------- Activity ----------------------------- */

function Activity({ project: p, data }: { project: Project; data: Data }) {
  const itemIds = new Set(data.items.filter((i) => i.projectId === p.id).map((i) => i.id));
  const taskIds = new Set(data.tasks.filter((t) => t.links.projectId === p.id).map((t) => t.id));
  const logs = data.logs.filter((l) => l.ref && ((l.ref.type === 'project' && l.ref.id === p.id) || (l.ref.type === 'projectItem' && itemIds.has(l.ref.id)) || (l.ref.type === 'task' && taskIds.has(l.ref.id))));
  const completions = data.tasks.filter((t) => taskIds.has(t.id) && t.completedAt).map((t) => ({ id: `c-${t.id}`, at: t.completedAt!, summary: `Completed task “${t.title}”${t.actualMinutes ? ` in ${formatDuration(t.actualMinutes)}` : ''}` }));
  const rows = [...logs.map((l) => ({ id: l.id, at: l.at, summary: l.summary })), ...completions].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
  return rows.length === 0 ? (
    <EmptyState compact icon={History} title="No activity yet" />
  ) : (
    <Card>
      <CardBody className="space-y-1.5">
        {rows.map((r) => (
          <div key={r.id} className="flex gap-3 text-[13px]">
            <span className="w-36 shrink-0 text-faint">{formatDateTime(r.at)}</span>
            <span>{r.summary}</span>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Dialog ------------------------------ */

function ProjectDialog({ open, project, data, onOpenChange, onCreated }: { open: boolean; project?: Project; data: Data; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={project ? 'Edit project' : 'New project'}>
      {open && <ProjectForm project={project} data={data} onDone={(id) => { onOpenChange(false); if (id) onCreated(id); }} />}
    </Dialog>
  );
}

const COLORS = ['#69AAFF', '#A48BFF', '#4FD1A5', '#F5B14C', '#FF7A85', '#5ED3F3', '#E8EDF7'];

function ProjectForm({ project, data, onDone }: { project?: Project; data: Data; onDone: (id?: string) => void }) {
  const [d, setD] = useState({
    title: project?.title ?? '',
    description: project?.description ?? '',
    status: project?.status ?? ('active' as ProjectStatus),
    category: project?.category ?? 'Projects',
    color: project?.color ?? COLORS[0],
    deadline: project?.deadline ?? '',
    goalId: project?.goalId ?? '',
    dependsOn: project?.dependsOn ?? [],
  });
  const others = data.projects.filter((x) => x.id !== project?.id);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const payload = { ...d, deadline: d.deadline || null, goalId: d.goalId || null };
        if (project) {
          const ok = await act(() => updateProject(project.id, payload).then(() => true), 'Project saved');
          if (ok) onDone();
        } else {
          const p = await act(() => createProject(payload), 'Project created');
          if (p) onDone(p.id);
        }
      }}
    >
      <Field label="Title"><Input autoFocus value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>
      <Field label="Description"><Textarea rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status">
          <Select value={d.status} onChange={(e) => setD({ ...d, status: e.target.value as ProjectStatus })}>
            {(['planning', 'active', 'paused', 'completed', 'archived'] as const).map((s) => <option key={s}>{s}</option>)}
          </Select>
        </Field>
        <Field label="Category"><Input value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })} /></Field>
        <Field label="Deadline"><Input type="date" value={d.deadline} onChange={(e) => setD({ ...d, deadline: e.target.value })} /></Field>
        <Field label="Goal">
          <Select value={d.goalId} onChange={(e) => setD({ ...d, goalId: e.target.value })}>
            <option value="">None</option>
            {data.goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Colour">
        <div className="flex gap-2">
          {COLORS.map((c) => (
            <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => setD({ ...d, color: c })} className={cn('size-7 rounded-full border-2', d.color === c ? 'border-text' : 'border-transparent')} style={{ background: c }} />
          ))}
        </div>
      </Field>
      {others.length > 0 && (
        <Field label="Depends on projects" hint="Circular dependencies are rejected.">
          <div className="flex flex-wrap gap-1.5">
            {others.map((o) => (
              <Chip key={o.id} active={d.dependsOn.includes(o.id)} onClick={() => setD({ ...d, dependsOn: d.dependsOn.includes(o.id) ? d.dependsOn.filter((x) => x !== o.id) : [...d.dependsOn, o.id] })}>{o.title}</Chip>
            ))}
          </div>
        </Field>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" onClick={() => onDone()}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={!d.title.trim()}>{project ? 'Save' : 'Create project'}</Button>
      </div>
    </form>
  );
}
