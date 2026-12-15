import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, CalendarCheck, CheckCircle2, Clock, FolderKanban, Gauge, Network, Target, Timer, Trophy } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { db } from '@/db/db';
import type { Task } from '@/db/types';
import { SKILL_STATES } from '@/db/types';
import { goalProgress } from '@/core/engines/goal';
import { dailyCompletions, deadlineAdherence, estimationAccuracy, linearSlope, schedulingAccuracy, weightedGrade } from '@/core/engines/insight';
import { Card, CardBody, CardHeader, PageHeader, Progress, Segmented, Stat } from '@/components/ui';
import { addDays, formatDate, formatDuration, localDate, parseLocalDate, round, startOfDay, startOfWeek } from '@/lib/time';

/** Categorical series colours, validated for the dark surface (CVD and contrast checks pass). */
const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const STATE_COLOR: Record<string, string> = { locked: '#3a465c', available: '#338ced', learning: '#9887ef', practicing: '#d28e05', mastered: '#00a888' };
const tooltipStyle = { background: 'var(--color-surface-2)', border: '1px solid var(--color-line)', borderRadius: 8, fontSize: 12, color: 'var(--color-text)' };
const tick = { fill: 'var(--color-faint)', fontSize: 10 };
const grid = <CartesianGrid stroke="var(--color-line)" vertical={false} />;

function useAnalyticsData() {
  return useLiveQuery(async () => {
    const [tasks, goals, objectives, milestones, snapshots, trees, nodes, projects, logs, subjects, records, sessions, games, prefs] = await Promise.all([
      db.tasks.toArray(),
      db.goals.toArray(),
      db.objectives.toArray(),
      db.milestones.toArray(),
      db.progressSnapshots.toArray(),
      db.skillTrees.toArray(),
      db.skillNodes.toArray(),
      db.projects.toArray(),
      db.activityLogs.toArray(),
      db.subjects.toArray(),
      db.academicRecords.toArray(),
      db.athleticSessions.toArray(),
      db.gameRecords.toArray(),
      db.preferences.get('prefs'),
    ]);
    return { tasks, goals, objectives, milestones, snapshots, trees, nodes, projects, logs, subjects, records, sessions, games, prefs };
  });
}
type Data = NonNullable<ReturnType<typeof useAnalyticsData>>;

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-[13px] text-muted">{children}</p>;
}

export function Analytics() {
  const data = useAnalyticsData();
  const [range, setRange] = useState<'7' | '30' | '90'>('30');
  if (!data) return null;
  const days = Number(range);
  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="11 · Analytics"
        title="Analytics"
        subtitle="Charts built only from what you have recorded. Where there isn’t enough data yet, it says so."
        actions={<Segmented value={range} onChange={setRange} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 [&>*]:min-w-0">
        <Completion data={data} days={days} />
        <Workload data={data} days={days} />
        <TimeAllocation data={data} days={days} />
        <Accuracy data={data} />
        <GoalProgression data={data} days={days} />
        <SkillMastery data={data} />
        <ProjectActivity data={data} days={days} />
        <AcademicPerformance data={data} />
        <AthleticPerformance data={data} days={days} />
        <EstimationTable data={data} />
      </div>
    </div>
  );
}

/* --------------------------- Task completion --------------------------- */

function Completion({ data, days }: { data: Data; days: number }) {
  const now = new Date();
  const series = dailyCompletions(data.tasks, now, days);
  const total = series.reduce((a, d) => a + d.count, 0);
  const slope = linearSlope(series.map((d) => d.count));
  const created = data.tasks.filter((t) => new Date(t.createdAt) >= addDays(startOfDay(now), -days + 1)).length;
  return (
    <Card>
      <CardHeader title="Task completion" icon={CheckCircle2} subtitle={`Tasks completed per day, last ${days} days`} />
      <CardBody>
        <div className="mb-3 grid grid-cols-3 gap-2">
          <Stat label="Completed" value={total} />
          <Stat label="Per day" value={round(total / days, 1)} />
          <Stat label="Created" value={created} hint={total || created ? `${total >= created ? 'keeping up' : `${created - total} more created than done`}` : undefined} />
        </div>
        {total === 0 ? (
          <Empty>No tasks completed in this period.</Empty>
        ) : (
          <>
            <div className="h-44" role="img" aria-label={`${total} tasks completed in ${days} days`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} margin={{ top: 6, right: 6, bottom: 0, left: -24 }}>
                  {grid}
                  <XAxis dataKey="date" tickFormatter={(d) => formatDate(d, { month: 'short', day: 'numeric' })} tick={tick} axisLine={false} tickLine={false} minTickGap={20} />
                  <YAxis allowDecimals={false} tick={tick} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(105,170,255,0.06)' }} labelFormatter={(d) => formatDate(String(d))} formatter={(v, _n, item) => [`${v} task(s), ${formatDuration(item.payload.minutes) || '0 min'} logged`, 'Completed']} />
                  <Bar isAnimationActive={false} dataKey="count" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            {days >= 14 && total >= 5 && <p className="mt-2 text-[11px] text-faint">Trend: {Math.abs(slope) < 0.02 ? 'steady' : slope > 0 ? 'rising' : 'falling'} ({slope >= 0 ? '+' : ''}{round(slope * 7, 2)} per day each week, linear fit).</p>}
          </>
        )}
      </CardBody>
    </Card>
  );
}

/* ---------------------------- Weekly workload ---------------------------- */

function weeks(n: number, now = new Date()) {
  const s = startOfWeek(now);
  return Array.from({ length: n }, (_, i) => addDays(s, -7 * (n - 1 - i)));
}

function Workload({ data, days }: { data: Data; days: number }) {
  const ws = weeks(Math.max(4, Math.ceil(days / 7)));
  const rows = ws.map((w) => {
    const end = addDays(w, 7);
    const inWeek = (iso: string | null) => !!iso && new Date(iso) >= w && new Date(iso) < end;
    const tasks = data.tasks.filter((t) => t.status === 'done' && inWeek(t.completedAt)).reduce((a, t) => a + (t.actualMinutes ?? 0), 0);
    const training = data.sessions.filter((s) => parseLocalDate(s.date) >= w && parseLocalDate(s.date) < end).reduce((a, s) => a + s.durationMinutes, 0);
    const planned = data.tasks.reduce((a, t) => a + t.scheduledBlocks.filter((b) => inWeek(b.start)).reduce((x, b) => x + (new Date(b.end).getTime() - new Date(b.start).getTime()) / 60000, 0), 0);
    return { week: localDate(w), Tasks: Math.round(tasks / 6) / 10, Training: Math.round(training / 6) / 10, planned: Math.round(planned / 6) / 10 };
  });
  const any = rows.some((r) => r.Tasks || r.Training);
  return (
    <Card>
      <CardHeader title="Weekly workload" icon={Gauge} subtitle="Hours of completed task time and training per week" />
      <CardBody>
        {!any ? (
          <Empty>No logged task time or training sessions yet. Record actual minutes when completing tasks.</Empty>
        ) : (
          <div className="h-56" role="img" aria-label="Weekly hours, tasks and training">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 6, right: 6, bottom: 0, left: -24 }}>
                {grid}
                <XAxis dataKey="week" tickFormatter={(d) => formatDate(d, { month: 'short', day: 'numeric' })} tick={tick} axisLine={false} tickLine={false} />
                <YAxis tick={tick} axisLine={false} tickLine={false} unit="h" />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(105,170,255,0.06)' }} labelFormatter={(d) => `Week of ${formatDate(String(d))}`} formatter={(v, n) => [`${v} h`, n]} />
                <Legend wrapperStyle={{ fontSize: 11, color: 'var(--color-muted)' }} iconType="circle" iconSize={8} />
                <Bar isAnimationActive={false} dataKey="Tasks" stackId="a" fill={SERIES[0]} stroke="var(--color-surface)" strokeWidth={2} maxBarSize={36} />
                <Bar isAnimationActive={false} dataKey="Training" stackId="a" fill={SERIES[1]} stroke="var(--color-surface)" strokeWidth={2} radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ---------------------------- Time allocation ---------------------------- */

function TimeAllocation({ data, days }: { data: Data; days: number }) {
  const from = addDays(startOfDay(new Date()), -days + 1);
  const m = new Map<string, number>();
  for (const t of data.tasks) {
    if (t.status !== 'done' || !t.completedAt || new Date(t.completedAt) < from || !t.actualMinutes) continue;
    m.set(t.category, (m.get(t.category) ?? 0) + t.actualMinutes);
  }
  const training = data.sessions.filter((s) => parseLocalDate(s.date) >= from).reduce((a, s) => a + s.durationMinutes, 0);
  if (training) m.set('Training (sessions)', (m.get('Training (sessions)') ?? 0) + training);
  const rows = [...m.entries()].map(([category, minutes]) => ({ category, minutes })).sort((a, b) => b.minutes - a.minutes);
  const total = rows.reduce((a, r) => a + r.minutes, 0);
  return (
    <Card>
      <CardHeader title="Time allocation" icon={Clock} subtitle={`Recorded time by category, last ${days} days`} />
      <CardBody>
        {!rows.length ? (
          <Empty>No recorded time in this period.</Empty>
        ) : (
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.category} className="text-[12px]">
                <div className="mb-0.5 flex justify-between"><span>{r.category}</span><span className="tabular-nums text-muted">{formatDuration(r.minutes)} · {Math.round((r.minutes / total) * 100)}%</span></div>
                <Progress value={(r.minutes / rows[0].minutes) * 100} />
              </div>
            ))}
            <p className="pt-1 text-[11px] text-faint">Total {formatDuration(total)}. Only completed tasks with actual minutes and logged sessions count.</p>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------- Scheduling and deadlines ------------------------- */

function Accuracy({ data }: { data: Data }) {
  const sched = schedulingAccuracy(data.tasks);
  const dl = deadlineAdherence(data.tasks);
  const est = estimationAccuracy(data.tasks, () => 'all', 50)[0];
  return (
    <Card>
      <CardHeader title="Planning accuracy" icon={CalendarCheck} subtitle="How plans compare with what actually happened" />
      <CardBody className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Done on scheduled day" value={sched.rate == null ? '—' : `${Math.round(sched.rate * 100)}%`} hint={sched.scheduled ? `${sched.onDay} of ${sched.scheduled} scheduled tasks` : 'no scheduled tasks completed yet'} />
          <Stat label="Deadlines met" value={dl.rate == null ? '—' : `${Math.round(dl.rate * 100)}%`} hint={dl.total ? `${dl.onTime} of ${dl.total} with deadlines` : 'no completed tasks with deadlines'} />
          <Stat label="Actual ÷ estimate" value={est ? `${round(est.ratio, 2)}×` : '—'} hint={est ? `over ${est.count} tasks; avg error ${Math.round(est.mape)}%` : 'needs estimates and actual times'} />
        </div>
        {sched.scheduled > 0 && sched.late > 0 && <p className="text-[12px] text-muted">{sched.late} scheduled task(s) were finished on a later day than planned.</p>}
      </CardBody>
    </Card>
  );
}

function EstimationTable({ data }: { data: Data }) {
  const [by, setBy] = useState<'category' | 'kind'>('category');
  const rows = estimationAccuracy(data.tasks, by === 'category' ? (t: Task) => t.category : (t: Task) => t.kind).sort((a, b) => b.count - a.count);
  return (
    <Card>
      <CardHeader title="Duration estimation accuracy" icon={Timer} subtitle="Last 10 completed tasks per group with both an estimate and an actual time" action={<Segmented size="sm" value={by} onChange={setBy} options={[{ value: 'category', label: 'Category' }, { value: 'kind', label: 'Kind' }]} />} />
      <CardBody className="overflow-x-auto">
        {!rows.length ? (
          <Empty>Complete tasks with an estimate and record the actual time to see this.</Empty>
        ) : (
          <table className="w-full text-[12px]">
            <thead><tr className="text-left text-faint"><th className="py-1 font-medium">{by === 'category' ? 'Category' : 'Kind'}</th><th className="text-right font-medium">Tasks</th><th className="text-right font-medium">Avg estimate</th><th className="text-right font-medium">Avg actual</th><th className="text-right font-medium">Actual ÷ est.</th><th className="text-right font-medium">Avg error</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.group} className="border-t border-line/60">
                  <td className="py-1.5">{r.group}</td>
                  <td className="text-right tabular-nums">{r.count}{r.count < 3 && <span className="text-faint"> (few)</span>}</td>
                  <td className="text-right tabular-nums">{formatDuration(Math.round(r.avgEstimate))}</td>
                  <td className="text-right tabular-nums">{formatDuration(Math.round(r.avgActual))}</td>
                  <td className={`text-right tabular-nums ${r.ratio > 1.25 ? 'text-warning' : r.ratio < 0.8 ? 'text-accent' : ''}`}>{round(r.ratio, 2)}×</td>
                  <td className="text-right tabular-nums">{Math.round(r.mape)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.length > 0 && <p className="mt-2 text-[11px] text-faint">Above 1× means things take longer than planned. The Adaptive Learning Engine starts adjusting a group after 3 observations.</p>}
      </CardBody>
    </Card>
  );
}

/* ---------------------------- Goal progression ---------------------------- */

function GoalProgression({ data, days }: { data: Data; days: number }) {
  const inputs = { tasks: data.tasks, skillNodes: data.nodes, academicRecords: data.records };
  const active = data.goals.filter((g) => g.status === 'active').slice(0, 7);
  const from = localDate(addDays(new Date(), -days + 1));
  const ids = active.map((g) => g.id);
  const snaps = data.snapshots.filter((s) => s.entityType === 'goal' && ids.includes(s.entityId) && s.date >= from);
  const dates = [...new Set(snaps.map((s) => s.date))].sort();
  const trendGoals = active.filter((g) => snaps.filter((s) => s.entityId === g.id).length >= 2).slice(0, 3);
  const rows = dates.map((d) => {
    const r: Record<string, string | number | null> = { date: d };
    for (const g of trendGoals) r[g.id] = snaps.find((s) => s.entityId === g.id && s.date === d)?.value ?? null;
    return r;
  });
  return (
    <Card>
      <CardHeader title="Goal progression" icon={Target} subtitle="Current weighted progress, and daily snapshots where recorded" />
      <CardBody className="space-y-3">
        {!active.length ? (
          <Empty>No active goals.</Empty>
        ) : (
          active.map((g) => {
            const p = goalProgress(g, data.objectives, data.milestones, inputs).value;
            return (
              <div key={g.id} className="text-[12px]">
                <div className="mb-0.5 flex justify-between"><span>{g.title}</span><span className="tabular-nums text-muted">{p == null ? 'not measurable yet' : `${Math.round(p)}%`}</span></div>
                <Progress value={p} />
              </div>
            );
          })
        )}
        {active.length > 0 && (trendGoals.length === 0 ? (
          <p className="text-[11px] text-faint">A trend line appears once a goal has snapshots on at least two days in this period. Snapshots are recorded on days its progress is recomputed.</p>
        ) : (
          <div className="h-44" role="img" aria-label="Goal progress over time">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 6, right: 12, bottom: 0, left: -24 }}>
                {grid}
                <XAxis dataKey="date" tickFormatter={(d) => formatDate(d, { month: 'short', day: 'numeric' })} tick={tick} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tick={tick} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} labelFormatter={(d) => formatDate(String(d))} formatter={(v, n) => [`${Math.round(Number(v))}%`, active.find((g) => g.id === n)?.title ?? n]} />
                {trendGoals.length > 1 && <Legend formatter={(id) => active.find((g) => g.id === id)?.title ?? id} wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />}
                {trendGoals.map((g, i) => <Line isAnimationActive={false} key={g.id} type="monotone" dataKey={g.id} stroke={SERIES[i]} strokeWidth={2} dot={{ r: 3 }} connectNulls />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Skill mastery ------------------------------ */

function SkillMastery({ data }: { data: Data }) {
  const rows = data.trees.map((t) => {
    const ns = data.nodes.filter((n) => n.treeId === t.id);
    const r: Record<string, string | number> = { tree: t.title, total: ns.length };
    for (const s of SKILL_STATES) r[s] = ns.filter((n) => n.state === s).length;
    return r;
  }).filter((r) => (r.total as number) > 0);
  const masteredDates = data.nodes.filter((n) => n.masteredAt).map((n) => localDate(n.masteredAt!)).sort();
  return (
    <Card>
      <CardHeader title="Skill mastery" icon={Network} subtitle="Skills in each state, per tree" />
      <CardBody>
        {!rows.length ? (
          <Empty>No skill trees with skills yet.</Empty>
        ) : (
          <>
            <div style={{ height: Math.max(90, rows.length * 44 + 40) }} role="img" aria-label="Skill states per tree">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 8, bottom: 0, left: 8 }}>
                  <XAxis type="number" allowDecimals={false} tick={tick} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="tree" tick={{ ...tick, fill: 'var(--color-muted)', fontSize: 11 }} axisLine={false} tickLine={false} width={110} />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(105,170,255,0.06)' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                  {SKILL_STATES.map((s, i) => <Bar isAnimationActive={false} key={s} dataKey={s} stackId="s" fill={STATE_COLOR[s]} stroke="var(--color-surface)" strokeWidth={2} radius={i === SKILL_STATES.length - 1 ? [0, 4, 4, 0] : 0} maxBarSize={22} />)}
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-[11px] text-faint">{masteredDates.length ? `${masteredDates.length} skill(s) mastered, most recently on ${formatDate(masteredDates[masteredDates.length - 1])}.` : 'No skills mastered yet.'}</p>
          </>
        )}
      </CardBody>
    </Card>
  );
}

/* ----------------------------- Project activity ----------------------------- */

function ProjectActivity({ data, days }: { data: Data; days: number }) {
  const from = addDays(startOfDay(new Date()), -days + 1).toISOString();
  const rows = data.projects.filter((p) => p.status !== 'archived').map((p) => {
    const taskIds = new Set(data.tasks.filter((t) => t.links.projectId === p.id).map((t) => t.id));
    const events = data.logs.filter((l) => l.at >= from && l.ref && ((l.ref.type === 'project' && l.ref.id === p.id) || (l.ref.type === 'task' && taskIds.has(l.ref.id)))).length;
    const done = data.tasks.filter((t) => taskIds.has(t.id) && t.status === 'done' && t.completedAt && t.completedAt >= from).length;
    const idle = Math.floor((Date.now() - new Date(p.lastActivityAt).getTime()) / 86400000);
    return { title: p.title, events, done, idle, status: p.status };
  }).sort((a, b) => b.done - a.done || b.events - a.events);
  return (
    <Card>
      <CardHeader title="Project activity" icon={FolderKanban} subtitle={`Tasks completed in the last ${days} days`} />
      <CardBody>
        {!rows.length ? (
          <Empty>No projects yet.</Empty>
        ) : (
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.title} className="text-[12px]">
                <div className="mb-0.5 flex justify-between gap-2"><span className="truncate">{r.title}</span><span className={`shrink-0 tabular-nums ${r.status === 'active' && r.idle >= 7 ? 'text-warning' : 'text-muted'}`}>{r.done} done · last activity {r.idle === 0 ? 'today' : `${r.idle}d ago`}</span></div>
                <Progress value={rows[0].done ? (r.done / rows[0].done) * 100 : 0} />
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* --------------------------- Academic performance --------------------------- */

function AcademicPerformance({ data }: { data: Data }) {
  const rows = data.subjects.filter((s) => s.active).map((s) => {
    const recs = data.records.filter((r) => r.subjectId === s.id);
    return { name: s.name, color: s.color, grade: weightedGrade(recs, s.weights), target: s.targetPercent, graded: recs.filter((r) => r.score != null).length };
  });
  const graded = data.records.filter((r) => r.score != null && r.maxScore).sort((a, b) => (a.dueAt ?? a.updatedAt).localeCompare(b.dueAt ?? b.updatedAt));
  return (
    <Card>
      <CardHeader title="Academic performance" icon={BookOpen} subtitle="Weighted grade per subject against your target" />
      <CardBody className="space-y-2">
        {!rows.length ? (
          <Empty>No subjects yet.</Empty>
        ) : (
          rows.map((r) => (
            <div key={r.name} className="text-[12px]">
              <div className="mb-0.5 flex justify-between"><span>{r.name}</span><span className="tabular-nums text-muted">{r.grade == null ? 'no grades yet' : `${round(r.grade, 1)}%`}{r.target != null && ` · target ${r.target}%`} · {r.graded} graded</span></div>
              <div className="relative">
                <Progress value={r.grade} tone={r.grade != null && r.target != null && r.grade < r.target ? 'warning' : 'accent'} />
                {r.target != null && <span className="absolute -top-0.5 h-3 w-0.5 rounded bg-text" style={{ left: `${r.target}%` }} title={`Target ${r.target}%`} />}
              </div>
            </div>
          ))
        )}
        {graded.length > 0 && (
          <div className="pt-2">
            <div className="mb-1 text-[11px] font-semibold tracking-wider text-faint uppercase">Graded items</div>
            <div className="space-y-0.5">
              {graded.slice(-6).reverse().map((r) => (
                <div key={r.id} className="flex justify-between text-[12px]"><span className="truncate text-muted">{r.title}</span><span className="tabular-nums">{round((r.score! / r.maxScore!) * 100, 1)}%</span></div>
              ))}
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* --------------------------- Athletic performance --------------------------- */

function AthleticPerformance({ data, days }: { data: Data; days: number }) {
  const stats = data.prefs?.athletics.stats ?? [];
  const games = data.games.slice().sort((a, b) => a.date.localeCompare(b.date));
  const key = stats.find((s) => games.some((g) => g.stats[s.key] != null))?.key;
  const label = stats.find((s) => s.key === key)?.label;
  const from = localDate(addDays(new Date(), -days + 1));
  const recent = data.sessions.filter((s) => s.date >= from);
  const byType = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of recent) m.set(s.type, (m.get(s.type) ?? 0) + s.durationMinutes);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [recent]);
  return (
    <Card>
      <CardHeader title="Athletic performance" icon={Trophy} subtitle={`Training mix (last ${days} days) and game ${label?.toLowerCase() ?? 'stats'}`} />
      <CardBody className="space-y-3">
        {!recent.length && !games.length ? (
          <Empty>No sessions or games logged.</Empty>
        ) : (
          <>
            {byType.length > 0 && (
              <div className="h-36" role="img" aria-label="Training minutes by session type">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byType.map(([type, minutes]) => ({ type, minutes }))} margin={{ top: 6, right: 6, bottom: 0, left: -20 }}>
                    {grid}
                    <XAxis dataKey="type" tick={tick} axisLine={false} tickLine={false} />
                    <YAxis tick={tick} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(105,170,255,0.06)' }} formatter={(v) => [formatDuration(Number(v)), 'Time']} />
                    <Bar isAnimationActive={false} dataKey="minutes" radius={[4, 4, 0, 0]} maxBarSize={32}>
                      {byType.map((_, i) => <Cell key={i} fill={SERIES[1]} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            {key && games.length >= 2 ? (
              <div className="h-36" role="img" aria-label={`${label} per game`}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={games.map((g) => ({ date: g.date, v: g.stats[key] ?? null, opp: g.opponent }))} margin={{ top: 6, right: 12, bottom: 0, left: -20 }}>
                    {grid}
                    <XAxis dataKey="date" tickFormatter={(d) => formatDate(d, { month: 'short', day: 'numeric' })} tick={tick} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={tick} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={tooltipStyle} labelFormatter={(d, p) => `${formatDate(String(d))} vs ${p?.[0]?.payload?.opp ?? ''}`} formatter={(v) => [v, label]} />
                    <Line isAnimationActive={false} type="monotone" dataKey="v" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4, fill: SERIES[0], stroke: 'var(--color-surface)', strokeWidth: 2 }} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-[11px] text-faint">A game trend needs at least two games with stats.</p>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}

