import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Activity,
  AlarmClock,
  ArrowRight,
  Brain,
  CalendarDays,
  Check,
  Clock,
  Coffee,
  FolderKanban,
  GraduationCap,
  History,
  Lightbulb,
  ListOrdered,
  Plus,
  Settings2,
  Sparkles,
  Sun,
  Target,
  Zap,
  ChevronUp,
  ChevronDown,
  Moon,
  X,
} from 'lucide-react';
import { db } from '@/db/db';
import type { DashboardWidget, WidgetType } from '@/db/types';
import { useCoreContext, useNow } from '@/hooks/data';
import { computePriorities } from '@/core/engines/priority';
import { decideNextActions } from '@/core/engines/decision';
import { generateInsights } from '@/core/engines/insight';
import { weightedGrade } from '@/core/engines/insight';
import { respondToOption } from '@/core/service';
import { updatePrefs } from '@/db/repo';
import type { ContextSnapshot } from '@/core/engines/context';
import { act, useUI } from '@/app/store';
import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Progress, Ring, Switch } from '@/components/ui';
import { TaskRow } from '@/components/task-editor';
import { CaptureForm } from '@/components/quick-capture';
import { agendaFor } from '@/components/agenda';
import { cn } from '@/lib/utils';
import { addDays, formatDuration, formatTime, relative, formatDate, DAY, localDate, startOfDay } from '@/lib/time';
import { DEFAULT_DASHBOARD } from '@/db/defaults';

const WIDGET_LABELS: Record<WidgetType, string> = {
  briefing: 'Daily briefing',
  nextAction: 'Recommended next action',
  schedule: 'Today’s schedule',
  deadlines: 'Upcoming deadlines',
  priorities: 'Priority tasks',
  objectives: 'Active objectives',
  projects: 'Project overview',
  insights: 'Relevant insights',
  capture: 'Quick capture',
  activity: 'Recent activity',
  academics: 'Academics',
  athletics: 'Athletics',
};

const WIDE: WidgetType[] = ['briefing'];

export function CommandCentre() {
  const ctx = useCoreContext();
  const [customize, setCustomize] = useState(false);
  if (!ctx) return <LoadingGrid />;
  const widgets = (ctx.prefs.dashboard?.length ? ctx.prefs.dashboard : DEFAULT_DASHBOARD).filter((w) => w.visible);
  return (
    <div className="animate-fade-in">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {widgets.map((w) => (
          <div key={w.type} className={cn('min-w-0', WIDE.includes(w.type) && 'lg:col-span-2 2xl:col-span-3')}>
            <Widget type={w.type} ctx={ctx} onCustomize={() => setCustomize(true)} />
          </div>
        ))}
      </div>
      <div className="mt-6 flex justify-center">
        <Button variant="ghost" size="sm" onClick={() => setCustomize(true)}>
          <Settings2 /> Customize widgets
        </Button>
      </div>
      <CustomizeDialog open={customize} onOpenChange={setCustomize} widgets={ctx.prefs.dashboard?.length ? ctx.prefs.dashboard : DEFAULT_DASHBOARD} />
    </div>
  );
}

function LoadingGrid() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className={cn('h-48 animate-pulse rounded-2xl border border-line bg-surface', i === 0 && 'lg:col-span-2')} />
      ))}
    </div>
  );
}

function Widget({ type, ctx, onCustomize }: { type: WidgetType; ctx: ContextSnapshot; onCustomize: () => void }) {
  switch (type) {
    case 'briefing':
      return <Briefing ctx={ctx} onCustomize={onCustomize} />;
    case 'nextAction':
      return <NextAction ctx={ctx} />;
    case 'schedule':
      return <Schedule ctx={ctx} />;
    case 'deadlines':
      return <Deadlines ctx={ctx} />;
    case 'priorities':
      return <Priorities ctx={ctx} />;
    case 'objectives':
      return <Objectives ctx={ctx} />;
    case 'projects':
      return <Projects ctx={ctx} />;
    case 'insights':
      return <Insights ctx={ctx} />;
    case 'capture':
      return (
        <Card>
          <CardHeader title="Quick capture" icon={Plus} />
          <CardBody>
            <CaptureForm compact />
          </CardBody>
        </Card>
      );
    case 'activity':
      return <RecentActivity />;
    case 'academics':
      return <AcademicsWidget ctx={ctx} />;
    case 'athletics':
      return <AthleticsWidget ctx={ctx} />;
  }
}

/* ------------------------------ Briefing ------------------------------ */

function Briefing({ ctx, onCustomize }: { ctx: ContextSnapshot; onCustomize: () => void }) {
  const now = useNow(30_000);
  const h = now.getHours();
  const greet = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const GreetIcon = h < 5 || h >= 20 ? Moon : Sun;
  const dayEnd = startOfDay(addDays(now, 1));
  const commitments = ctx.todayOccurrences.filter((o) => o.source === 'event' && o.end > now);
  const dueToday = ctx.openTasks.filter((t) => t.deadline && new Date(t.deadline) >= now && new Date(t.deadline) < dayEnd);
  const overdue = ctx.openTasks.filter((t) => t.deadline && new Date(t.deadline) < now);
  const examsSoon = ctx.academicRecords.filter((r) => r.type === 'exam' && r.dueAt && new Date(r.dueAt) > now && new Date(r.dueAt).getTime() - now.getTime() < 7 * DAY && r.status !== 'graded');
  const inbox = ctx.tasks.filter((t) => t.status === 'inbox').length;
  const lines: { icon: typeof Clock; text: React.ReactNode; tone?: 'warning' }[] = [];
  lines.push({ icon: CalendarDays, text: commitments.length ? <>{commitments.length} commitment{commitments.length === 1 ? '' : 's'} left today{ctx.nextCommitment ? <> · next: <b className="text-text">{ctx.nextCommitment.title}</b> at {formatTime(ctx.nextCommitment.start)}</> : null}</> : 'No more commitments today' });
  lines.push({ icon: Clock, text: <>{formatDuration(ctx.freeMinutesToday)} of free time left in your planning hours</> });
  if (dueToday.length) lines.push({ icon: AlarmClock, text: <>{dueToday.length} task{dueToday.length === 1 ? '' : 's'} due today</> });
  if (overdue.length) lines.push({ icon: AlarmClock, text: <>{overdue.length} overdue</>, tone: 'warning' });
  if (examsSoon.length) lines.push({ icon: GraduationCap, text: <>{examsSoon.length} exam{examsSoon.length === 1 ? '' : 's'} in the next 7 days</> });
  if (inbox) lines.push({ icon: Plus, text: <>{inbox} item{inbox === 1 ? '' : 's'} in your inbox to sort</> });
  const isEmpty = ctx.tasks.length === 0 && ctx.events.length === 0 && ctx.goals.length === 0;

  return (
    <Card glow className="overflow-hidden">
      <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-accent/10 blur-3xl" />
      <div className="relative grid gap-5 p-5 sm:p-6 md:grid-cols-[1fr_auto]">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-accent">
            <GreetIcon className="size-3.5" /> {formatDate(now, { weekday: 'long', month: 'long', day: 'numeric' })}
          </div>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            {greet}
            {ctx.prefs.name ? `, ${ctx.prefs.name}` : ''}.
          </h1>
          {isEmpty ? (
            <p className="mt-3 max-w-xl text-sm text-muted">
              GODSPEED OS learns from what you record. Add your commitments, a few tasks and one goal, and the Command Centre will start planning with you.
            </p>
          ) : (
            <ul className="mt-3 grid gap-1.5 text-sm text-muted sm:grid-cols-2">
              {lines.map((l, i) => (
                <li key={i} className={cn('flex items-center gap-2', l.tone === 'warning' && 'text-warning')}>
                  <l.icon className={cn('size-4 shrink-0', l.tone === 'warning' ? 'text-warning' : 'text-faint')} />
                  <span>{l.text}</span>
                </li>
              ))}
            </ul>
          )}
          {isEmpty && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/onboarding">
                <Button variant="primary" size="sm">
                  <Sparkles /> Guided setup
                </Button>
              </Link>
              <Link to="/planner?new=event">
                <Button size="sm">Add a commitment</Button>
              </Link>
              <Link to="/objectives">
                <Button size="sm">Set a goal</Button>
              </Link>
            </div>
          )}
        </div>
        <div className="flex items-start gap-3 md:flex-col md:items-end">
          <div className="grid flex-1 grid-cols-3 gap-2 text-center md:flex-none">
            <MiniStat label="Done today" value={ctx.workload.completedTasksToday} />
            <MiniStat label="Focused" value={formatDuration(ctx.workload.completedMinutesToday)} />
            <MiniStat label="Open" value={ctx.openTasks.length} />
          </div>
          <Button variant="ghost" size="iconSm" onClick={onCustomize} aria-label="Customize dashboard" className="ml-auto">
            <Settings2 />
          </Button>
        </div>
      </div>
    </Card>
  );
}

function MiniStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-[#0b1019]/80 px-3 py-2">
      <div className="font-display text-lg font-semibold">{value}</div>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">{label}</div>
    </div>
  );
}

/* ----------------------------- Next action ---------------------------- */

function NextAction({ ctx }: { ctx: ContextSnapshot }) {
  const result = useMemo(() => decideNextActions(ctx), [ctx]);
  const [showWhy, setShowWhy] = useState(false);
  const openTask = useUI((s) => s.openTask);
  const top = result.recommendations[0];
  const others = result.recommendations.slice(1);
  if (!top) return null;
  const respond = (response: 'accepted' | 'rejected' | 'postponed') =>
    act(() => respondToOption(top, result, response, response === 'postponed' ? { until: new Date(Date.now() + 2 * 3600000) } : {}), response === 'accepted' ? (top.kind === 'rest' ? 'Enjoy the break' : 'Started. Timer optional from the task.') : response === 'postponed' ? 'Hidden for 2 hours' : 'Noted. Ranking adjusted.');
  return (
    <Card className="flex h-full flex-col">
      <CardHeader title="Recommended next action" icon={Zap} action={<Link to="/core" className="text-xs text-accent hover:underline">Core →</Link>} />
      <CardBody className="flex flex-1 flex-col">
        <div className="rounded-xl border border-accent/30 bg-gradient-to-br from-accent/10 to-transparent p-4">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/15">{top.kind === 'rest' ? <Coffee className="size-5 text-accent" /> : <Zap className="size-5 text-accent" />}</div>
            <div className="min-w-0 flex-1">
              <button className="text-left font-display text-[17px] font-semibold leading-snug hover:text-accent" onClick={() => top.task && openTask(top.task.id)}>
                {top.title}
              </button>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <Badge tone="accent">{formatDuration(top.estimatedMinutes)}</Badge>
                {top.priority != null && <Badge>Priority {top.priority.toFixed(0)}</Badge>}
                <Badge>Fit {top.score.toFixed(0)}</Badge>
              </div>
            </div>
          </div>
          <p className="mt-3 text-sm text-muted">{top.reasoning[0]}</p>
          {showWhy && (
            <ul className="mt-2 space-y-1 text-xs text-muted">
              {top.reasoning.slice(1).map((r, i) => (
                <li key={i}>• {r}</li>
              ))}
              {result.constraints.map((c, i) => (
                <li key={`c${i}`} className="text-faint">
                  ◦ {c}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" size="sm" onClick={() => respond('accepted')}>
              <Check /> {top.kind === 'rest' ? 'Take it' : 'Start'}
            </Button>
            <Button size="sm" onClick={() => respond('postponed')}>
              Later
            </Button>
            <Button size="sm" variant="ghost" onClick={() => respond('rejected')}>
              <X /> Not this
            </Button>
            <Button size="sm" variant="link" onClick={() => setShowWhy((s) => !s)}>
              {showWhy ? 'Less' : 'Why?'}
            </Button>
          </div>
        </div>
        {others.length > 0 && (
          <div className="mt-3 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">Alternatives</div>
            {others.map((o, i) => (
              <button key={i} onClick={() => o.task && openTask(o.task.id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-muted hover:bg-surface-2 hover:text-text">
                {o.kind === 'rest' ? <Coffee className="size-3.5 text-faint" /> : <ArrowRight className="size-3.5 text-faint" />}
                <span className="flex-1 truncate">{o.title}</span>
                <span className="font-mono text-xs text-faint">{o.score.toFixed(0)}</span>
              </button>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Schedule ------------------------------ */

function Schedule({ ctx }: { ctx: ContextSnapshot }) {
  const navigate = useNavigate();
  const now = ctx.now;
  const items = agendaFor(now, 1, ctx.events, ctx.prefs, ctx.tasks, { includeProtected: true }).filter((i) => i.end > startOfDay(now));
  const upcoming = items.filter((i) => i.end > now);
  return (
    <Card className="h-full">
      <CardHeader title="Today’s schedule" icon={CalendarDays} action={<Button size="sm" variant="ghost" onClick={() => navigate('/core?run=plan-today')}><Brain /> Plan today</Button>} />
      <CardBody>
        {upcoming.length === 0 ? (
          <EmptyState compact icon={CalendarDays} title="Nothing else scheduled today" action={<Button size="sm" onClick={() => navigate('/core?run=plan-today')}>Generate today’s plan</Button>}>
            {ctx.openTasks.length ? 'You have open tasks. Let GODSPEED Core place them in your free time.' : 'Enjoy the space, or add a commitment in the Planner.'}
          </EmptyState>
        ) : (
          <ol className="relative space-y-1 border-l border-line pl-4">
            {upcoming.slice(0, 8).map((i) => {
              const live = i.start <= now && i.end > now;
              return (
                <li key={i.key} className="relative">
                  <span className={cn('absolute -left-[21px] top-3 size-2.5 rounded-full border-2 border-bg', i.kind === 'task' ? 'bg-accent' : i.kind === 'protected' ? 'bg-violet' : 'bg-muted', live && 'shadow-[0_0_10px_var(--color-accent)]')} />
                  <div className={cn('flex items-center gap-3 rounded-lg px-2 py-1.5', live && 'bg-accent-soft')}>
                    <span className="w-16 shrink-0 font-mono text-xs text-muted tabular-nums">{i.start < startOfDay(now) ? `→${formatTime(i.end)}` : formatTime(i.start)}</span>
                    <div className="min-w-0 flex-1">
                      <div className={cn('truncate text-sm', i.done && 'text-faint line-through', i.kind === 'protected' && 'text-muted')}>{i.title}</div>
                      <div className="text-[11px] text-faint">
                        {i.sub} · {formatDuration((i.end.getTime() - i.start.getTime()) / 60000)}
                      </div>
                    </div>
                    {live && <Badge tone="accent">Now</Badge>}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Deadlines ----------------------------- */

function Deadlines({ ctx }: { ctx: ContextSnapshot }) {
  const navigate = useNavigate();
  const horizon = ctx.now.getTime() + 7 * DAY;
  const items = [
    ...ctx.openTasks.filter((t) => t.deadline && new Date(t.deadline).getTime() < horizon && !t.routineId).map((t) => ({ id: t.id, title: t.title, at: t.deadline!, kind: 'Task', taskId: t.id, path: null as string | null })),
    ...ctx.academicRecords.filter((r) => r.dueAt && new Date(r.dueAt).getTime() < horizon && new Date(r.dueAt) > addDays(ctx.now, -7) && r.status !== 'graded' && r.status !== 'submitted').map((r) => ({ id: r.id, title: r.title, at: r.dueAt!, kind: `${ctx.subjects.find((s) => s.id === r.subjectId)?.name ?? ''} ${r.type}`, taskId: null as string | null, path: `/academics/${r.subjectId}` })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const openTask = useUI((s) => s.openTask);
  return (
    <Card className="h-full">
      <CardHeader title="Upcoming deadlines" icon={AlarmClock} subtitle="Next 7 days" />
      <CardBody>
        {items.length === 0 ? (
          <EmptyState compact icon={AlarmClock} title="No deadlines this week" />
        ) : (
          <div className="space-y-1">
            {items.slice(0, 7).map((d) => {
              const overdue = new Date(d.at) < ctx.now;
              const hours = (new Date(d.at).getTime() - ctx.now.getTime()) / 3600000;
              return (
                <button key={d.id} onClick={() => (d.taskId ? openTask(d.taskId) : d.path && navigate(d.path))} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-surface-2">
                  <div className={cn('flex w-14 shrink-0 flex-col items-center rounded-lg border py-1', overdue ? 'border-danger/40 text-danger' : hours < 24 ? 'border-warning/40 text-warning' : 'border-line text-muted')}>
                    <span className="text-[10px] font-semibold uppercase">{formatDate(d.at, { weekday: 'short' })}</span>
                    <span className="font-display text-sm font-semibold">{new Date(d.at).getDate()}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{d.title}</div>
                    <div className="text-xs text-faint">
                      {d.kind} · {overdue ? 'overdue' : relative(d.at, ctx.now)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ----------------------------- Priorities ----------------------------- */

function Priorities({ ctx }: { ctx: ContextSnapshot }) {
  const run = useMemo(() => computePriorities(ctx), [ctx]);
  const openTask = useUI((s) => s.openTask);
  return (
    <Card className="h-full">
      <CardHeader title="Priority tasks" icon={ListOrdered} subtitle="Ranked live by the Priority Engine" action={<Button size="iconSm" variant="ghost" aria-label="New task" onClick={() => openTask(null)}><Plus /></Button>} />
      <CardBody>
        {run.ranked.length === 0 ? (
          <EmptyState compact icon={ListOrdered} title={ctx.openTasks.length ? 'Everything open is blocked or scheduled for later' : 'No open tasks'} action={<Button size="sm" onClick={() => openTask(null)}><Plus /> Add task</Button>} />
        ) : (
          <div>
            {run.ranked.slice(0, 6).map((r) => (
              <TaskRow key={r.task.id} task={r.task} score={r.score} />
            ))}
            {run.excluded.filter((e) => e.reason.startsWith('Blocked')).length > 0 && <p className="mt-2 px-2 text-xs text-faint">{run.excluded.filter((e) => e.reason.startsWith('Blocked')).length} blocked task(s) are excluded until their prerequisites are done.</p>}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ----------------------------- Objectives ----------------------------- */

function Objectives({ ctx }: { ctx: ContextSnapshot }) {
  const goals = ctx.goals.filter((g) => g.status === 'active');
  return (
    <Card className="h-full">
      <CardHeader title="Active objectives" icon={Target} action={<Link to="/objectives" className="text-xs text-accent hover:underline">All →</Link>} />
      <CardBody>
        {goals.length === 0 ? (
          <EmptyState compact icon={Target} title="No active goals" action={<Link to="/objectives"><Button size="sm">Create a goal</Button></Link>}>
            Goals give the Priority Engine something to align your work with.
          </EmptyState>
        ) : (
          <div className="space-y-3">
            {goals.slice(0, 4).map((g) => {
              const p = ctx.goalProgress.get(g.id);
              const nextMilestone = p?.objectives.flatMap((o) => o.progress.milestones).find((m) => !m.progress.done && !m.blocked);
              return (
                <Link key={g.id} to={`/objectives/${g.id}`} className="flex items-center gap-3 rounded-xl p-1.5 hover:bg-surface-2">
                  <Ring value={p?.value ?? null} size={48} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{g.title}</div>
                    <div className="truncate text-xs text-faint">{p?.value == null ? 'Add milestones to measure progress' : nextMilestone ? `Next: ${nextMilestone.milestone.title}` : 'All milestones done'}</div>
                  </div>
                  {g.targetDate && <span className="text-xs text-faint">{formatDate(g.targetDate, { month: 'short', day: 'numeric' })}</span>}
                </Link>
              );
            })}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Projects ------------------------------ */

function Projects({ ctx }: { ctx: ContextSnapshot }) {
  const projects = ctx.projects.filter((p) => p.status === 'active' || p.status === 'planning');
  return (
    <Card className="h-full">
      <CardHeader title="Project overview" icon={FolderKanban} action={<Link to="/projects" className="text-xs text-accent hover:underline">All →</Link>} />
      <CardBody>
        {projects.length === 0 ? (
          <EmptyState compact icon={FolderKanban} title="No active projects" action={<Link to="/projects"><Button size="sm">Start a project</Button></Link>} />
        ) : (
          <div className="space-y-3">
            {projects.slice(0, 5).map((p) => {
              const tasks = ctx.tasks.filter((t) => t.links.projectId === p.id && t.status !== 'cancelled');
              const done = tasks.filter((t) => t.status === 'done').length;
              const idle = (ctx.now.getTime() - new Date(p.lastActivityAt).getTime()) / DAY;
              const bugs = ctx.projectItems.filter((i) => i.projectId === p.id && i.type === 'bug' && (i.status === 'open' || i.status === 'in_progress')).length;
              return (
                <Link key={p.id} to={`/projects/${p.id}`} className="block rounded-xl p-1.5 hover:bg-surface-2">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="size-2.5 rounded-full" style={{ background: p.color }} />
                    <span className="flex-1 truncate font-medium">{p.title}</span>
                    {bugs > 0 && <Badge tone="danger">{bugs} bug{bugs === 1 ? '' : 's'}</Badge>}
                    <span className={cn('text-xs', idle >= 14 ? 'text-warning' : 'text-faint')}>{idle < 1 ? 'active today' : `${Math.floor(idle)}d idle`}</span>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <Progress value={tasks.length ? (done / tasks.length) * 100 : null} />
                    <span className="w-14 shrink-0 text-right text-xs text-faint">{tasks.length ? `${done}/${tasks.length}` : 'no tasks'}</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Insights ------------------------------ */

function Insights({ ctx }: { ctx: ContextSnapshot }) {
  const snaps = useLiveQuery(() => db.progressSnapshots.toArray(), []);
  const insights = useMemo(() => generateInsights(ctx, snaps ?? []), [ctx, snaps]);
  return (
    <Card className="h-full">
      <CardHeader title="Relevant insights" icon={Lightbulb} action={<Link to="/analytics" className="text-xs text-accent hover:underline">Analytics →</Link>} />
      <CardBody>
        {insights.length === 0 ? (
          <EmptyState compact icon={Lightbulb} title="Not enough history yet">
            Insights appear once there’s real data to analyse, like a few completed tasks with estimates and actual times.
          </EmptyState>
        ) : (
          <div className="space-y-2">
            {insights.slice(0, 4).map((i) => (
              <div key={i.id} className={cn('rounded-xl border p-3', i.tone === 'warning' ? 'border-warning/25 bg-warning/5' : i.tone === 'positive' ? 'border-success/20 bg-success/5' : 'border-line bg-[#0c121c]')}>
                <div className="flex items-center gap-2 text-sm font-medium">
                  {i.title}
                  {i.kind === 'pattern' && <Badge tone="violet">Tentative</Badge>}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted">{i.text}</p>
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Activity ------------------------------ */

function RecentActivity() {
  const logs = useLiveQuery(() => db.activityLogs.orderBy('at').reverse().limit(8).toArray(), []) ?? [];
  return (
    <Card className="h-full">
      <CardHeader title="Recent activity" icon={History} />
      <CardBody>
        {logs.length === 0 ? (
          <EmptyState compact icon={History} title="No activity yet" />
        ) : (
          <ul className="space-y-2">
            {logs.map((l) => (
              <li key={l.id} className="flex items-start gap-2 text-sm">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent/70" />
                <span className="flex-1 text-muted">{l.summary}</span>
                <span className="shrink-0 text-[11px] text-faint">{relative(l.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Academics ----------------------------- */

function AcademicsWidget({ ctx }: { ctx: ContextSnapshot }) {
  const subjects = ctx.subjects.filter((s) => s.active);
  return (
    <Card className="h-full">
      <CardHeader title="Academics" icon={GraduationCap} action={<Link to="/academics" className="text-xs text-accent hover:underline">Open →</Link>} />
      <CardBody>
        {subjects.length === 0 ? (
          <EmptyState compact icon={GraduationCap} title="No subjects yet" />
        ) : (
          <div className="space-y-2">
            {subjects.map((s) => {
              const g = weightedGrade(ctx.academicRecords.filter((r) => r.subjectId === s.id), s.weights);
              const next = ctx.academicRecords.filter((r) => r.subjectId === s.id && r.dueAt && new Date(r.dueAt) > ctx.now && r.status !== 'graded').sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))[0];
              return (
                <Link key={s.id} to={`/academics/${s.id}`} className="flex items-center gap-3 rounded-lg p-1.5 text-sm hover:bg-surface-2">
                  <span className="size-2.5 rounded-full" style={{ background: s.color }} />
                  <span className="flex-1 truncate">{s.name}</span>
                  <span className="truncate text-xs text-faint">{next ? `${next.title} ${relative(next.dueAt!, ctx.now)}` : ''}</span>
                  <span className={cn('w-12 text-right font-mono text-xs', g != null && s.targetPercent != null && g < s.targetPercent ? 'text-warning' : 'text-muted')}>{g == null ? '—' : `${g.toFixed(0)}%`}</span>
                </Link>
              );
            })}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function AthleticsWidget({ ctx }: { ctx: ContextSnapshot }) {
  const last = [...ctx.athleticSessions].sort((a, b) => b.date.localeCompare(a.date))[0];
  const today = localDate(ctx.now);
  return (
    <Card className="h-full">
      <CardHeader title="Athletics" icon={Activity} action={<Link to="/athletics" className="text-xs text-accent hover:underline">Open →</Link>} />
      <CardBody>
        <div className="grid grid-cols-3 gap-2">
          <MiniStat label="7-day load" value={Math.round(ctx.workload.athleticLoad7d)} />
          <MiniStat label="4-wk avg" value={Math.round(ctx.workload.athleticLoad28dWeeklyAvg)} />
          <MiniStat label="Check-in" value={ctx.recovery ? '✓' : '—'} />
        </div>
        <p className="mt-3 text-sm text-muted">{last ? `Last session: ${last.title} (${last.durationMinutes} min, RPE ${last.intensity}) ${last.date === today ? 'today' : relative(last.date + 'T12:00:00', ctx.now)}.` : 'No sessions logged yet.'}</p>
        {!ctx.recovery && (
          <Link to="/athletics?checkin=1">
            <Button size="sm" className="mt-3">
              Do today’s recovery check-in
            </Button>
          </Link>
        )}
      </CardBody>
    </Card>
  );
}

/* ---------------------------- Customization --------------------------- */

export function CustomizeDialog({ open, onOpenChange, widgets }: { open: boolean; onOpenChange: (o: boolean) => void; widgets: DashboardWidget[] }) {
  const all: DashboardWidget[] = [...widgets, ...DEFAULT_DASHBOARD.filter((d) => !widgets.some((w) => w.type === d.type))];
  const save = (next: DashboardWidget[]) => updatePrefs({ dashboard: next });
  const move = (i: number, dir: -1 | 1) => {
    const next = [...all];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    void save(next);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Customize Command Centre" description="Choose and order the widgets on your dashboard." footer={<Button variant="ghost" onClick={() => save(DEFAULT_DASHBOARD.map((d) => ({ ...d })))}>Reset to default</Button>}>
      <div className="space-y-1">
        {all.map((w, i) => (
          <div key={w.type} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2">
            <Switch checked={w.visible} onCheckedChange={(v) => save(all.map((x) => (x.type === w.type ? { ...x, visible: v } : x)))} label={WIDGET_LABELS[w.type]} />
            <div className="flex-1" />
            <Button variant="ghost" size="iconSm" onClick={() => move(i, -1)} aria-label={`Move ${WIDGET_LABELS[w.type]} up`} disabled={i === 0}>
              <ChevronUp />
            </Button>
            <Button variant="ghost" size="iconSm" onClick={() => move(i, 1)} aria-label={`Move ${WIDGET_LABELS[w.type]} down`} disabled={i === all.length - 1}>
              <ChevronDown />
            </Button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
