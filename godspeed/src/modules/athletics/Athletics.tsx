import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Activity, BedDouble, ClipboardList, Dumbbell, HeartPulse, Network, Pencil, Plus, Settings2, Target, Trash2, Trophy, X } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { db } from '@/db/db';
import type { AthleticSession, AthleticSessionType, GameRecord, RecoveryCheckin, StatDefinition } from '@/db/types';
import { deleteAthleticSession, deleteGame, logAthleticSession, logGame, saveAthleticReview, saveRecoveryCheckin, updateAthleticSession, updateGame, updatePrefs } from '@/db/repo';
import { act } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { Badge, Button, Card, CardBody, CardHeader, Chip, Dialog, EmptyState, Field, Input, PageHeader, Select, Stat, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';
import { addDays, formatDate, formatDuration, localDate, parseLocalDate, round, startOfWeek } from '@/lib/time';
import { STATE_STYLE } from '@/modules/skills/SkillTrees';

const SESSION_TYPES: AthleticSessionType[] = ['practice', 'training', 'skills', 'conditioning', 'recovery', 'assessment'];
const tooltipStyle = { background: 'var(--color-surface-2)', border: '1px solid var(--color-line)', borderRadius: 8, fontSize: 12 };
const axisTick = { fill: 'var(--color-faint)', fontSize: 10 };

function useAthleticData() {
  return useLiveQuery(async () => {
    const [sessions, games, checkins, reviews, prefs, trees, nodes, goals] = await Promise.all([
      db.athleticSessions.toArray(),
      db.gameRecords.toArray(),
      db.recoveryCheckins.toArray(),
      db.athleticReviews.toArray(),
      db.preferences.get('prefs'),
      db.skillTrees.toArray(),
      db.skillNodes.toArray(),
      db.goals.toArray(),
    ]);
    return { sessions, games, checkins, reviews, prefs: prefs!, trees, nodes, goals };
  });
}
type Data = NonNullable<ReturnType<typeof useAthleticData>>;
const load = (s: AthleticSession) => s.durationMinutes * s.intensity;

export function Athletics() {
  const data = useAthleticData();
  const [params, setParams] = useSearchParams();
  const [sessionDialog, setSessionDialog] = useState<{ open: boolean; session?: AthleticSession }>({ open: false });
  const [gameDialog, setGameDialog] = useState<{ open: boolean; game?: GameRecord }>({ open: false });
  const tab = params.get('tab') ?? (params.get('checkin') ? 'recovery' : 'overview');

  useEffect(() => {
    if (params.get('log') === 'session') {
      setSessionDialog({ open: true });
      params.delete('log');
      setParams(params, { replace: true });
    } else if (params.get('log') === 'game') {
      setGameDialog({ open: true });
      params.delete('log');
      setParams(params, { replace: true });
    }
  }, [params, setParams]);

  if (!data?.prefs) return null;
  const setTab = (v: string) => {
    params.set('tab', v);
    params.delete('checkin');
    setParams(params, { replace: true });
  };

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="08 · Athletics"
        title="Athletics"
        subtitle={`${data.prefs.athletics.sport} development: practice, games, recovery and reflection. Rest is part of training.`}
        actions={
          <>
            <Button size="sm" onClick={() => setTab('recovery')}><BedDouble /> Check in</Button>
            <Button size="sm" onClick={() => setGameDialog({ open: true })}><Trophy /> Game</Button>
            <Button variant="primary" size="sm" onClick={() => setSessionDialog({ open: true })}><Plus /> Session</Button>
          </>
        }
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="overview"><Activity /> Overview</TabsTrigger>
          <TabsTrigger value="sessions"><Dumbbell /> Sessions</TabsTrigger>
          <TabsTrigger value="games"><Trophy /> Games</TabsTrigger>
          <TabsTrigger value="recovery"><HeartPulse /> Recovery</TabsTrigger>
          <TabsTrigger value="reviews"><ClipboardList /> Weekly review</TabsTrigger>
          <TabsTrigger value="setup"><Settings2 /> Stats setup</TabsTrigger>
        </TabsList>
        <TabsContent value="overview"><Overview data={data} /></TabsContent>
        <TabsContent value="sessions"><Sessions data={data} onEdit={(s) => setSessionDialog({ open: true, session: s })} /></TabsContent>
        <TabsContent value="games"><Games data={data} onEdit={(g) => setGameDialog({ open: true, game: g })} /></TabsContent>
        <TabsContent value="recovery"><Recovery data={data} /></TabsContent>
        <TabsContent value="reviews"><Reviews data={data} /></TabsContent>
        <TabsContent value="setup"><StatsSetup data={data} /></TabsContent>
      </Tabs>
      <SessionDialog open={sessionDialog.open} session={sessionDialog.session} data={data} onOpenChange={(o) => setSessionDialog({ open: o })} />
      <GameDialog open={gameDialog.open} game={gameDialog.game} stats={data.prefs.athletics.stats} onOpenChange={(o) => setGameDialog({ open: o })} />
    </div>
  );
}

/* ----------------------------- Overview ----------------------------- */

function weeklyLoads(sessions: AthleticSession[], weeks: number, now = new Date()) {
  const start0 = startOfWeek(now);
  return Array.from({ length: weeks }, (_, i) => {
    const ws = addDays(start0, -7 * (weeks - 1 - i));
    const we = addDays(ws, 7);
    const inWeek = sessions.filter((s) => {
      const d = parseLocalDate(s.date);
      return d >= ws && d < we;
    });
    return { week: localDate(ws), load: inWeek.reduce((a, s) => a + load(s), 0), minutes: inWeek.reduce((a, s) => a + s.durationMinutes, 0), sessions: inWeek.length };
  });
}

function Overview({ data }: { data: Data }) {
  const now = new Date();
  const weeks = weeklyLoads(data.sessions, 8, now);
  const thisWeek = weeks[weeks.length - 1];
  const ceiling = data.prefs.athletics.weeklyLoadCeiling;
  const today = data.checkins.find((c) => c.date === localDate(now));
  const last7 = data.checkins.filter((c) => c.date >= localDate(addDays(now, -6)));
  const sleepVals = last7.map((c) => c.sleepHours).filter((x): x is number => x != null);
  const avgSleep = sleepVals.length ? sleepVals.reduce((a, b) => a + b, 0) / sleepVals.length : null;
  const athleticTrees = data.trees.filter((t) => t.domain === 'athletic');
  const devGoals = data.goals.filter((g) => g.status === 'active' && (g.category.toLowerCase().includes('athlet') || g.linkedSkillTreeIds.some((id) => athleticTrees.some((t) => t.id === id))));
  const restDays = 7 - new Set(data.sessions.filter((s) => s.date >= localDate(addDays(now, -6)) && s.type !== 'recovery').map((s) => s.date)).size;
  const hasHistory = data.sessions.length > 0;

  const notes: { tone: 'warning' | 'info'; text: string }[] = [];
  if (today?.pain) notes.push({ tone: 'warning', text: `You reported pain today${today.painNotes ? ` (${today.painNotes})` : ''}. Consider rest and speak with your coach, trainer or a medical professional if it continues.` });
  if (today?.soreness != null && today.soreness >= 4) notes.push({ tone: 'warning', text: `Soreness ${today.soreness}/5 today. Lighter work or recovery may fit better.` });
  if (avgSleep != null && avgSleep < 7) notes.push({ tone: 'info', text: `Average sleep over your last ${sleepVals.length} check-ins is ${round(avgSleep, 1)} h.` });
  if (ceiling > 0 && thisWeek.load > ceiling) notes.push({ tone: 'warning', text: `This week’s load (${thisWeek.load}) is above the ceiling you set (${ceiling}).` });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="This week" value={`${thisWeek.sessions} sessions`} hint={formatDuration(thisWeek.minutes) || '0 min'} />
        <Stat label="Load (min × RPE)" value={thisWeek.load} hint={ceiling ? `ceiling ${ceiling}` : 'no ceiling set'} tone={ceiling && thisWeek.load > ceiling ? 'warning' : undefined} />
        <Stat label="Rest days (7d)" value={hasHistory ? restDays : '—'} hint="days without training" />
        <Stat label="Sleep (7d avg)" value={avgSleep == null ? '—' : `${round(avgSleep, 1)} h`} hint={`${sleepVals.length} check-in(s)`} />
      </div>
      {notes.length > 0 && (
        <Card className="border-warning/30 bg-warning/5">
          <CardBody className="space-y-1 py-3 text-[13px]">
            {notes.map((n, i) => <p key={i} className={n.tone === 'warning' ? 'text-warning' : 'text-muted'}>{n.text}</p>)}
          </CardBody>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader title="Weekly training load" icon={Activity} subtitle="Minutes × session RPE, last 8 weeks" />
          <CardBody>
            {!hasHistory ? (
              <p className="text-[13px] text-muted">Log sessions to see your load over time.</p>
            ) : (
              <div className="h-52" role="img" aria-label={`Weekly load, this week ${thisWeek.load}`}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={weeks} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                    <CartesianGrid stroke="var(--color-line)" vertical={false} />
                    <XAxis dataKey="week" tickFormatter={(d) => formatDate(d, { month: 'short', day: 'numeric' })} tick={axisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={axisTick} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(105,170,255,0.06)' }} labelFormatter={(d) => `Week of ${formatDate(String(d))}`} formatter={(v, _n, item) => [`${v} (${item.payload.sessions} sessions, ${formatDuration(item.payload.minutes)})`, 'Load']} />
                    {ceiling > 0 && <ReferenceLine y={ceiling} stroke="var(--color-warning)" strokeDasharray="4 4" label={{ value: 'ceiling', fill: 'var(--color-warning)', fontSize: 10, position: 'insideTopRight' }} />}
                    <Bar isAnimationActive={false} dataKey="load" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Development" icon={Target} />
          <CardBody className="space-y-3 text-[13px]">
            {devGoals.length === 0 && athleticTrees.length === 0 && <p className="text-muted">Link an athletic goal or skill tree to track development here.</p>}
            {devGoals.map((g) => <a key={g.id} href={`#/objectives?goal=${g.id}`} className="flex items-center gap-2 hover:text-accent"><Target className="size-3.5 text-accent" /> {g.title}</a>)}
            {athleticTrees.map((t) => {
              const ns = data.nodes.filter((n) => n.treeId === t.id);
              return (
                <a key={t.id} href={`#/skills?tree=${t.id}`} className="block rounded-lg border border-line/70 p-2.5 hover:border-line-2">
                  <div className="flex items-center gap-2"><Network className="size-3.5 text-violet" /> <span className="font-medium">{t.title}</span> <span className="ml-auto text-[11px] text-muted">{ns.filter((n) => n.state === 'mastered').length}/{ns.length} mastered</span></div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {ns.filter((n) => n.state === 'learning' || n.state === 'practicing').map((n) => <Badge key={n.id} tone={STATE_STYLE[n.state].tone}>{n.title}</Badge>)}
                  </div>
                </a>
              );
            })}
          </CardBody>
        </Card>
      </div>
      <Card>
        <CardHeader title="Recent sessions" icon={Dumbbell} />
        <CardBody className="space-y-1.5">
          {data.sessions.length === 0 && <p className="text-[13px] text-muted">No sessions logged yet.</p>}
          {data.sessions.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).map((s) => <SessionRow key={s.id} s={s} data={data} />)}
        </CardBody>
      </Card>
    </div>
  );
}

function SessionRow({ s, data, onEdit }: { s: AthleticSession; data: Data; onEdit?: () => void }) {
  return (
    <div className="flex flex-wrap items-start gap-2 rounded-xl border border-line/70 bg-bg/40 p-2.5 text-[13px]">
      <span className="w-20 shrink-0 text-[12px] text-faint">{formatDate(s.date)}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">{s.title}</span>
          <Badge tone="neutral">{s.type}</Badge>
          {s.teamCommitment && <Badge tone="violet">team</Badge>}
          <span className="text-[11px] text-muted">{formatDuration(s.durationMinutes)} · RPE {s.intensity} · load {load(s)}</span>
        </div>
        {s.focus.length > 0 && <div className="mt-0.5 text-[11px] text-muted">Focus: {s.focus.join(', ')}</div>}
        {s.drills.length > 0 && (
          <div className="mt-0.5 text-[11px] text-muted">
            {s.drills.map((d) => `${d.name}${d.attempted ? ` ${d.made ?? 0}/${d.attempted}` : d.reps ? ` ×${d.reps}` : ''}`).join(' · ')}
          </div>
        )}
        {s.skillNodeIds.length > 0 && <div className="mt-0.5 text-[11px] text-violet">Skills: {s.skillNodeIds.map((id) => data.nodes.find((n) => n.id === id)?.title).filter(Boolean).join(', ')}</div>}
        {s.coachFeedback && <div className="mt-1 text-[12px]"><span className="text-faint">Coach:</span> {s.coachFeedback}</div>}
        {s.reflection && <div className="mt-0.5 text-[12px]"><span className="text-faint">Reflection:</span> {s.reflection}</div>}
      </div>
      {onEdit && <Button size="iconSm" variant="ghost" aria-label="Edit session" onClick={onEdit}><Pencil /></Button>}
    </div>
  );
}

function Sessions({ data, onEdit }: { data: Data; onEdit: (s: AthleticSession) => void }) {
  const [type, setType] = useState<AthleticSessionType | 'all'>('all');
  const list = data.sessions.filter((s) => type === 'all' || s.type === type).sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {(['all', ...SESSION_TYPES] as const).map((t) => <Chip key={t} active={type === t} onClick={() => setType(t)}>{t}</Chip>)}
      </div>
      {list.length === 0 ? <EmptyState compact icon={Dumbbell} title="No sessions" /> : list.map((s) => <SessionRow key={s.id} s={s} data={data} onEdit={() => onEdit(s)} />)}
    </div>
  );
}

/* ------------------------------- Games ------------------------------- */

function Games({ data, onEdit }: { data: Data; onEdit: (g: GameRecord) => void }) {
  const stats = data.prefs.athletics.stats;
  const games = data.games.slice().sort((a, b) => a.date.localeCompare(b.date));
  const [statKey, setStatKey] = useState(stats[0]?.key ?? '');
  const averages = useMemo(() => stats.map((s) => {
    const vals = games.map((g) => g.stats[s.key]).filter((v): v is number => v != null);
    return { ...s, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, n: vals.length };
  }), [stats, games]);
  const has = (k: string) => stats.some((s) => s.key === k);
  const pctOf = (m: string, a: string) => {
    const made = games.reduce((x, g) => x + (g.stats[m] ?? 0), 0);
    const att = games.reduce((x, g) => x + (g.stats[a] ?? 0), 0);
    return att ? `${round((made / att) * 100, 1)}% (${made}/${att})` : null;
  };
  const series = games.filter((g) => g.stats[statKey] != null).map((g) => ({ date: g.date, value: g.stats[statKey], opponent: g.opponent }));
  const label = stats.find((s) => s.key === statKey)?.label ?? statKey;
  if (!games.length) return <EmptyState icon={Trophy} title="No games logged">Log a game with your stats. Which stats are tracked is set in Stats setup.</EmptyState>;
  const wins = games.filter((g) => g.teamScore != null && g.opponentScore != null && g.teamScore > g.opponentScore).length;
  const decided = games.filter((g) => g.teamScore != null && g.opponentScore != null).length;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Season averages" icon={Trophy} subtitle={`${games.length} game(s)${decided ? ` · ${wins}-${decided - wins}` : ''}`} />
        <CardBody>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            {averages.filter((a) => a.avg != null).map((a) => <Stat key={a.key} label={a.label} value={round(a.avg!, 1)} hint={`${a.n} game(s)`} />)}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 text-[12px] text-muted">
            {has('fgm') && has('fga') && pctOf('fgm', 'fga') && <span>FG {pctOf('fgm', 'fga')}</span>}
            {has('tpm') && has('tpa') && pctOf('tpm', 'tpa') && <span>3PT {pctOf('tpm', 'tpa')}</span>}
            {has('ftm') && has('fta') && pctOf('ftm', 'fta') && <span>FT {pctOf('ftm', 'fta')}</span>}
          </div>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Performance history" icon={Activity} action={<Select className="h-8 w-40" value={statKey} onChange={(e) => setStatKey(e.target.value)} aria-label="Stat">{stats.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>} />
        <CardBody>
          {series.length < 2 ? (
            <p className="text-[13px] text-muted">A trend needs at least two games with {label} recorded.</p>
          ) : (
            <div className="h-48" role="img" aria-label={`${label} per game`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series} margin={{ top: 8, right: 12, bottom: 0, left: -16 }}>
                  <CartesianGrid stroke="var(--color-line)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={(d) => formatDate(d, { month: 'short', day: 'numeric' })} tick={axisTick} axisLine={false} tickLine={false} />
                  <YAxis tick={axisTick} axisLine={false} tickLine={false} allowDecimals={false} />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(d, p) => `${formatDate(String(d))} vs ${p?.[0]?.payload?.opponent ?? ''}`} formatter={(v) => [v, label]} />
                  <Line isAnimationActive={false} type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2} dot={{ r: 4, fill: 'var(--accent)', stroke: 'var(--color-surface)', strokeWidth: 2 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Game log" icon={ClipboardList} />
        <CardBody className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[12px]">
            <thead>
              <tr className="text-left text-faint">
                <th className="py-1.5 pr-2 font-medium">Date</th>
                <th className="pr-2 font-medium">Opponent</th>
                <th className="pr-2 font-medium">Result</th>
                <th className="pr-2 font-medium">Min</th>
                {stats.map((s) => <th key={s.key} className="pr-2 text-right font-medium">{s.label}</th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {games.slice().reverse().map((g) => (
                <tr key={g.id} className="border-t border-line/60">
                  <td className="py-1.5 pr-2 text-muted">{formatDate(g.date)}</td>
                  <td className="pr-2">{g.home ? 'vs' : '@'} {g.opponent}</td>
                  <td className="pr-2">{g.teamScore != null && g.opponentScore != null ? <span className={g.teamScore > g.opponentScore ? 'text-success' : g.teamScore < g.opponentScore ? 'text-danger' : ''}>{g.teamScore > g.opponentScore ? 'W' : g.teamScore < g.opponentScore ? 'L' : 'T'} {g.teamScore}–{g.opponentScore}</span> : '—'}</td>
                  <td className="pr-2 tabular-nums">{g.minutes ?? '—'}</td>
                  {stats.map((s) => <td key={s.key} className="pr-2 text-right tabular-nums">{g.stats[s.key] ?? '—'}</td>)}
                  <td><Button size="iconSm" variant="ghost" aria-label="Edit game" onClick={() => onEdit(g)}><Pencil /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {games.some((g) => g.coachFeedback || g.reflection) && (
            <div className="mt-3 space-y-1.5">
              {games.slice().reverse().filter((g) => g.coachFeedback || g.reflection).slice(0, 5).map((g) => (
                <div key={g.id} className="text-[12px]"><span className="text-faint">{formatDate(g.date)} vs {g.opponent}:</span> {g.coachFeedback && <>Coach: {g.coachFeedback}. </>}{g.reflection}</div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

/* ----------------------------- Recovery ----------------------------- */

function Recovery({ data }: { data: Data }) {
  const today = localDate();
  const existing = data.checkins.find((c) => c.date === today);
  const [d, setD] = useState<Partial<RecoveryCheckin>>(() => existing ?? { sleepHours: null, sleepQuality: null, soreness: null, energy: null, pain: false, painNotes: '', notes: '' });
  const history = data.checkins.slice().sort((a, b) => a.date.localeCompare(b.date)).slice(-21);
  const scale = (key: 'sleepQuality' | 'soreness' | 'energy', label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => <Chip key={n} active={d[key] === n} onClick={() => setD({ ...d, [key]: d[key] === n ? null : n })}>{n}</Chip>)}
      </div>
    </Field>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader title={existing ? 'Today’s check-in (saved, edit any time)' : 'Today’s check-in'} icon={BedDouble} subtitle="Takes 20 seconds. Only you see it." />
        <CardBody>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              await act(() => saveRecoveryCheckin({ ...d, date: today }), 'Check-in saved');
            }}
          >
            <Field label="Sleep last night (hours)"><Input type="number" min={0} max={24} step={0.25} value={d.sleepHours ?? ''} onChange={(e) => setD({ ...d, sleepHours: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            {scale('sleepQuality', 'Sleep quality', '1 poor · 5 great')}
            {scale('soreness', 'Soreness', '1 none · 5 very sore')}
            {scale('energy', 'Energy', '1 drained · 5 fresh')}
            <Switch checked={!!d.pain} onCheckedChange={(v) => setD({ ...d, pain: v })} label="Any pain (not just soreness)?" />
            {d.pain && <Input placeholder="Where, and what kind?" value={d.painNotes ?? ''} onChange={(e) => setD({ ...d, painNotes: e.target.value })} aria-label="Pain notes" />}
            <Textarea rows={2} placeholder="Anything else" value={d.notes ?? ''} onChange={(e) => setD({ ...d, notes: e.target.value })} aria-label="Notes" />
            <Button variant="primary" type="submit">Save check-in</Button>
            <p className="text-[11px] text-faint">GODSPEED doesn’t diagnose anything. If pain persists, talk to a coach, athletic trainer or doctor.</p>
          </form>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Recent check-ins" icon={HeartPulse} subtitle="Sleep hours, last 21 check-ins" />
        <CardBody>
          {history.filter((c) => c.sleepHours != null).length >= 2 && (
            <div className="mb-3 h-36" role="img" aria-label="Sleep hours per day">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={history.filter((c) => c.sleepHours != null)} margin={{ top: 8, right: 8, bottom: 0, left: -24 }}>
                  <CartesianGrid stroke="var(--color-line)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={(x) => formatDate(x, { month: 'short', day: 'numeric' })} tick={axisTick} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 12]} ticks={[0, 4, 8, 12]} tick={axisTick} axisLine={false} tickLine={false} />
                  <ReferenceLine y={8} stroke="var(--color-line-2)" strokeDasharray="4 4" />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(x) => formatDate(String(x))} formatter={(v) => [`${v} h`, 'Sleep']} />
                  <Line isAnimationActive={false} type="monotone" dataKey="sleepHours" stroke="var(--color-violet)" strokeWidth={2} dot={{ r: 3, fill: 'var(--color-violet)' }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="space-y-1">
            {history.length === 0 && <p className="text-[13px] text-muted">No check-ins yet.</p>}
            {history.slice().reverse().slice(0, 10).map((c) => (
              <div key={c.id} className="flex flex-wrap gap-x-3 text-[12px]">
                <span className="w-20 text-faint">{formatDate(c.date)}</span>
                <span>Sleep {c.sleepHours ?? '—'} h</span>
                <span className="text-muted">quality {c.sleepQuality ?? '—'}</span>
                <span className={cn('text-muted', (c.soreness ?? 0) >= 4 && 'text-warning')}>soreness {c.soreness ?? '—'}</span>
                <span className="text-muted">energy {c.energy ?? '—'}</span>
                {c.pain && <span className="text-danger">pain</span>}
              </div>
            ))}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

/* ------------------------------ Reviews ------------------------------ */

function Reviews({ data }: { data: Data }) {
  const weekStart = localDate(startOfWeek(new Date()));
  const existing = data.reviews.find((r) => r.weekStart === weekStart);
  const [d, setD] = useState({ wentWell: existing?.wentWell ?? '', improve: existing?.improve ?? '', nextFocus: existing?.nextFocus ?? '' });
  const ws = startOfWeek(new Date());
  const week = data.sessions.filter((s) => parseLocalDate(s.date) >= ws);
  const games = data.games.filter((g) => parseLocalDate(g.date) >= ws);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader title={`Week of ${formatDate(weekStart, { month: 'long', day: 'numeric' })}`} icon={ClipboardList} subtitle={`${week.length} session(s), ${formatDuration(week.reduce((a, s) => a + s.durationMinutes, 0)) || '0 min'}, ${games.length} game(s) so far`} />
        <CardBody>
          <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); await act(() => saveAthleticReview({ weekStart, ...d }), 'Review saved'); }}>
            <Field label="What went well?"><Textarea rows={2} value={d.wentWell} onChange={(e) => setD({ ...d, wentWell: e.target.value })} /></Field>
            <Field label="What do I want to improve?"><Textarea rows={2} value={d.improve} onChange={(e) => setD({ ...d, improve: e.target.value })} /></Field>
            <Field label="Focus for next week"><Textarea rows={2} value={d.nextFocus} onChange={(e) => setD({ ...d, nextFocus: e.target.value })} /></Field>
            <Button variant="primary" type="submit" disabled={!d.wentWell.trim() && !d.improve.trim() && !d.nextFocus.trim()}>Save review</Button>
          </form>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Past reviews" icon={ClipboardList} />
        <CardBody className="space-y-3">
          {data.reviews.filter((r) => r.weekStart !== weekStart).length === 0 && <p className="text-[13px] text-muted">Past weekly reviews appear here.</p>}
          {data.reviews.filter((r) => r.weekStart !== weekStart).sort((a, b) => b.weekStart.localeCompare(a.weekStart)).map((r) => (
            <div key={r.id} className="space-y-0.5 rounded-xl border border-line/70 p-2.5 text-[12px]">
              <div className="font-medium">Week of {formatDate(r.weekStart)}</div>
              {r.wentWell && <div><span className="text-faint">Went well:</span> {r.wentWell}</div>}
              {r.improve && <div><span className="text-faint">Improve:</span> {r.improve}</div>}
              {r.nextFocus && <div><span className="text-faint">Next focus:</span> {r.nextFocus}</div>}
            </div>
          ))}
        </CardBody>
      </Card>
    </div>
  );
}

/* ---------------------------- Stats setup ---------------------------- */

function StatsSetup({ data }: { data: Data }) {
  const a = data.prefs.athletics;
  const [sport, setSport] = useState(a.sport);
  const [stats, setStats] = useState<StatDefinition[]>(a.stats);
  const [ceiling, setCeiling] = useState(String(a.weeklyLoadCeiling || ''));
  const [label, setLabel] = useState('');
  return (
    <Card className="max-w-2xl">
      <CardHeader title="Sport and statistics" icon={Settings2} subtitle="Game stats are fully customisable. Removing a stat hides it but keeps recorded values." />
      <CardBody className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Sport"><Input value={sport} onChange={(e) => setSport(e.target.value)} /></Field>
          <Field label="Weekly load ceiling" hint="min × RPE. 0 or blank means none."><Input type="number" min={0} value={ceiling} onChange={(e) => setCeiling(e.target.value)} /></Field>
        </div>
        <div className="space-y-1.5">
          {stats.map((s, i) => (
            <div key={s.key} className="flex items-center gap-2">
              <Input className="h-8" value={s.label} aria-label="Stat label" onChange={(e) => setStats(stats.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <code className="w-14 text-[11px] text-faint">{s.key}</code>
              <Switch checked={s.higherIsBetter} onCheckedChange={(v) => setStats(stats.map((x, j) => (j === i ? { ...x, higherIsBetter: v } : x)))} label="higher is better" />
              <Button size="iconSm" variant="ghost" aria-label="Remove stat" onClick={() => setStats(stats.filter((_, j) => j !== i))}><X /></Button>
            </div>
          ))}
        </div>
        <div className="flex gap-1.5">
          <Input className="h-8" placeholder="New stat, e.g. Charges drawn" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="New stat" />
          <Button size="sm" disabled={!label.trim()} onClick={() => {
            let key = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 16) || 'stat';
            while (stats.some((s) => s.key === key)) key += '_';
            setStats([...stats, { key, label: label.trim(), higherIsBetter: true }]);
            setLabel('');
          }}><Plus /> Stat</Button>
        </div>
        <Button variant="primary" onClick={() => void act(() => updatePrefs((p) => ({ athletics: { ...p.athletics, sport: sport.trim() || p.athletics.sport, stats: stats.filter((s) => s.label.trim()), weeklyLoadCeiling: Number(ceiling) || 0 } })), 'Saved')}>Save</Button>
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Dialogs ------------------------------ */

function SessionDialog({ open, session, data, onOpenChange }: { open: boolean; session?: AthleticSession; data: Data; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={session ? 'Edit session' : 'Log a session'} wide>
      {open && <SessionForm session={session} data={data} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

type Drill = AthleticSession['drills'][number];

function SessionForm({ session, data, onDone }: { session?: AthleticSession; data: Data; onDone: () => void }) {
  const [d, setD] = useState({
    date: session?.date ?? localDate(),
    type: session?.type ?? ('practice' as AthleticSessionType),
    title: session?.title ?? '',
    durationMinutes: session?.durationMinutes ?? 60,
    intensity: session?.intensity ?? 5,
    focus: session?.focus.join(', ') ?? '',
    skillNodeIds: session?.skillNodeIds ?? [],
    coachFeedback: session?.coachFeedback ?? '',
    reflection: session?.reflection ?? '',
    teamCommitment: session?.teamCommitment ?? true,
  });
  const [drills, setDrills] = useState<Drill[]>(session?.drills ?? []);
  const athleticNodes = data.nodes.filter((n) => data.trees.find((t) => t.id === n.treeId)?.domain === 'athletic' && n.state !== 'locked');
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const payload = { ...d, focus: d.focus.split(',').map((x) => x.trim()).filter(Boolean), drills: drills.filter((x) => x.name.trim()) };
        const ok = session ? await act(() => updateAthleticSession(session.id, payload).then(() => true), 'Saved') : await act(() => logAthleticSession(payload).then(() => true), 'Session logged');
        if (ok) onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Date"><Input type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} /></Field>
        <Field label="Type">
          <Select value={d.type} onChange={(e) => setD({ ...d, type: e.target.value as AthleticSessionType, teamCommitment: e.target.value === 'practice' })}>
            {SESSION_TYPES.map((t) => <option key={t}>{t}</option>)}
          </Select>
        </Field>
        <Field label="Minutes"><Input type="number" min={1} value={d.durationMinutes} onChange={(e) => setD({ ...d, durationMinutes: Number(e.target.value) })} /></Field>
        <Field label={`Effort (RPE) ${d.intensity}/10`}><input type="range" min={1} max={10} value={d.intensity} onChange={(e) => setD({ ...d, intensity: Number(e.target.value) })} className="mt-2 w-full accent-[var(--accent)]" aria-label="Session RPE" /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title"><Input value={d.title} placeholder="e.g. Team practice" onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>
        <Field label="Focus (comma separated)"><Input value={d.focus} placeholder="defense, ball handling" onChange={(e) => setD({ ...d, focus: e.target.value })} /></Field>
      </div>
      <Field label="Drills" hint="Track made/attempted for shooting, or reps.">
        <div className="space-y-1.5">
          {drills.map((dr, i) => (
            <div key={i} className="flex gap-1.5">
              <Input className="h-8" placeholder="Drill" value={dr.name} onChange={(e) => setDrills(drills.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Drill name" />
              <Input className="h-8 w-20" type="number" min={0} placeholder="Made" value={dr.made ?? ''} onChange={(e) => setDrills(drills.map((x, j) => (j === i ? { ...x, made: e.target.value === '' ? undefined : Number(e.target.value) } : x)))} aria-label="Made" />
              <Input className="h-8 w-20" type="number" min={0} placeholder="Att." value={dr.attempted ?? ''} onChange={(e) => setDrills(drills.map((x, j) => (j === i ? { ...x, attempted: e.target.value === '' ? undefined : Number(e.target.value) } : x)))} aria-label="Attempted" />
              <Input className="h-8 w-20" type="number" min={0} placeholder="Reps" value={dr.reps ?? ''} onChange={(e) => setDrills(drills.map((x, j) => (j === i ? { ...x, reps: e.target.value === '' ? undefined : Number(e.target.value) } : x)))} aria-label="Reps" />
              <Button size="iconSm" variant="ghost" aria-label="Remove drill" onClick={() => setDrills(drills.filter((_, j) => j !== i))}><X /></Button>
            </div>
          ))}
          <Button size="sm" variant="link" onClick={() => setDrills([...drills, { name: '' }])}><Plus /> Drill</Button>
        </div>
      </Field>
      {athleticNodes.length > 0 && (
        <Field label="Skills practised" hint={session ? 'Practice minutes are credited when a session is first logged.' : 'The session’s minutes are split across these skills as practice time.'}>
          <div className="flex flex-wrap gap-1.5">
            {athleticNodes.map((n) => <Chip key={n.id} active={d.skillNodeIds.includes(n.id)} onClick={() => setD({ ...d, skillNodeIds: d.skillNodeIds.includes(n.id) ? d.skillNodeIds.filter((x) => x !== n.id) : [...d.skillNodeIds, n.id] })}>{n.title}</Chip>)}
          </div>
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Coach feedback"><Textarea rows={2} value={d.coachFeedback} onChange={(e) => setD({ ...d, coachFeedback: e.target.value })} /></Field>
        <Field label="Your reflection"><Textarea rows={2} value={d.reflection} onChange={(e) => setD({ ...d, reflection: e.target.value })} /></Field>
      </div>
      <Switch checked={d.teamCommitment} onCheckedChange={(v) => setD({ ...d, teamCommitment: v })} label="Team commitment" />
      <div className="flex justify-between pt-1">
        {session ? <Button size="sm" variant="danger" onClick={async () => { if (await confirmAction({ title: 'Delete this session?', confirmLabel: 'Delete', danger: true })) { await act(() => deleteAthleticSession(session.id), 'Deleted'); onDone(); } }}><Trash2 /> Delete</Button> : <span />}
        <Button variant="primary" type="submit" disabled={!(d.durationMinutes > 0)}>Save</Button>
      </div>
    </form>
  );
}

function GameDialog({ open, game, stats, onOpenChange }: { open: boolean; game?: GameRecord; stats: StatDefinition[]; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={game ? 'Edit game' : 'Log a game'} wide>
      {open && <GameForm game={game} stats={stats} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function GameForm({ game, stats, onDone }: { game?: GameRecord; stats: StatDefinition[]; onDone: () => void }) {
  const [d, setD] = useState({
    date: game?.date ?? localDate(),
    opponent: game?.opponent ?? '',
    competition: game?.competition ?? '',
    home: game?.home ?? true,
    teamScore: game?.teamScore != null ? String(game.teamScore) : '',
    opponentScore: game?.opponentScore != null ? String(game.opponentScore) : '',
    minutes: game?.minutes != null ? String(game.minutes) : '',
    coachFeedback: game?.coachFeedback ?? '',
    reflection: game?.reflection ?? '',
  });
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(game?.stats ?? {}).map(([k, v]) => [k, String(v)])));
  const num = (s: string) => (s === '' ? null : Number(s));
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const st: Record<string, number> = {};
        for (const [k, v] of Object.entries(values)) if (v !== '') st[k] = Number(v);
        const payload = { ...d, teamScore: num(d.teamScore), opponentScore: num(d.opponentScore), minutes: num(d.minutes), stats: st };
        const ok = game ? await act(() => updateGame(game.id, payload).then(() => true), 'Saved') : await act(() => logGame(payload).then(() => true), 'Game logged');
        if (ok) onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Date"><Input type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} /></Field>
        <Field label="Opponent" className="col-span-1 sm:col-span-2"><Input value={d.opponent} onChange={(e) => setD({ ...d, opponent: e.target.value })} /></Field>
        <Field label="Where">
          <Select value={d.home ? 'home' : 'away'} onChange={(e) => setD({ ...d, home: e.target.value === 'home' })}><option value="home">Home</option><option value="away">Away</option></Select>
        </Field>
        <Field label="Our score"><Input type="number" min={0} value={d.teamScore} onChange={(e) => setD({ ...d, teamScore: e.target.value })} /></Field>
        <Field label="Their score"><Input type="number" min={0} value={d.opponentScore} onChange={(e) => setD({ ...d, opponentScore: e.target.value })} /></Field>
        <Field label="Minutes played"><Input type="number" min={0} value={d.minutes} onChange={(e) => setD({ ...d, minutes: e.target.value })} /></Field>
        <Field label="Competition"><Input value={d.competition} onChange={(e) => setD({ ...d, competition: e.target.value })} /></Field>
      </div>
      <Field label="Your stats" hint="Leave blank if not tracked.">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {stats.map((s) => (
            <label key={s.key} className="text-[11px] text-muted">
              {s.label}
              <Input className="mt-0.5 h-8" type="number" min={0} value={values[s.key] ?? ''} onChange={(e) => setValues({ ...values, [s.key]: e.target.value })} />
            </label>
          ))}
        </div>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Coach feedback"><Textarea rows={2} value={d.coachFeedback} onChange={(e) => setD({ ...d, coachFeedback: e.target.value })} /></Field>
        <Field label="Your reflection"><Textarea rows={2} value={d.reflection} onChange={(e) => setD({ ...d, reflection: e.target.value })} /></Field>
      </div>
      <div className="flex justify-between pt-1">
        {game ? <Button size="sm" variant="danger" onClick={async () => { if (await confirmAction({ title: `Delete the game vs ${game.opponent}?`, confirmLabel: 'Delete', danger: true })) { await act(() => deleteGame(game.id), 'Deleted'); onDone(); } }}><Trash2 /> Delete</Button> : <span />}
        <Button variant="primary" type="submit" disabled={!d.opponent.trim()}>Save</Button>
      </div>
    </form>
  );
}

