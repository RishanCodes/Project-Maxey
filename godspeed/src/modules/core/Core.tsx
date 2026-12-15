import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Brain, Check, Clock, Cog, FileClock, History, Lightbulb, ListChecks, Loader2, Play, RotateCcw, Sparkles, Undo2, Workflow, X, Zap, AlarmClock, Coffee, CalendarCheck } from 'lucide-react';
import { db } from '@/db/db';
import type { PriorityWeights, Recommendation, WeeklyReview } from '@/db/types';
import { COMMANDS, type CommandResult } from '@/core/commands';
import { respondToRecommendation, generateWeeklyReview, type StoredProposal } from '@/core/service';
import { decideNextActions } from '@/core/engines/decision';
import { FACTOR_LABELS, normaliseWeights } from '@/core/engines/priority';
import { describePreference } from '@/core/engines/learning';
import { DEFAULT_WEIGHTS } from '@/db/defaults';
import { updatePrefs } from '@/db/repo';
import { useCoreContext } from '@/hooks/data';
import { act, useUI } from '@/app/store';
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Progress, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';
import { formatDate, formatDateTime, formatDuration, formatTime, localDate, relative } from '@/lib/time';

export function Core() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('workspace');
  const [result, setResult] = useState<CommandResult | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const pendingCount = useLiveQuery(() => db.recommendations.where('status').equals('pending').filter((r) => r.type !== 'next_action' && r.type !== 'rest').count(), []) ?? 0;

  const run = async (id: string) => {
    const c = COMMANDS.find((x) => x.id === id);
    if (!c) return;
    setRunning(id);
    setTab('workspace');
    try {
      setResult(await c.run());
    } catch (e) {
      useUI.getState().toast({ title: 'Command failed', body: (e as Error).message, tone: 'error' });
    } finally {
      setRunning(null);
    }
  };

  useEffect(() => {
    const id = params.get('run');
    if (id) {
      params.delete('run');
      setParams(params, { replace: true });
      void run(id);
    }
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="animate-fade-in">
      <PageHeader eyebrow="02 · Intelligence" title="GODSPEED Core" icon={Brain} subtitle="Deterministic, explainable intelligence. Every result is computed from your own records on this device." />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="workspace">
            <Sparkles /> Workspace
          </TabsTrigger>
          <TabsTrigger value="pending">
            <ListChecks /> Pending {pendingCount > 0 && <Badge tone="accent">{pendingCount}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="reviews">
            <CalendarCheck /> Weekly reviews
          </TabsTrigger>
          <TabsTrigger value="history">
            <History /> Decision history
          </TabsTrigger>
          <TabsTrigger value="learned">
            <Lightbulb /> Learned
          </TabsTrigger>
          <TabsTrigger value="automation">
            <Workflow /> Automation activity
          </TabsTrigger>
          <TabsTrigger value="config">
            <Cog /> Configuration
          </TabsTrigger>
        </TabsList>

        <TabsContent value="workspace">
          <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
            <div className="space-y-4">
              <Card>
                <CardHeader title="Commands" icon={Zap} subtitle="Each runs real engine functions" />
                <CardBody className="space-y-1">
                  {COMMANDS.map((c) => (
                    <button key={c.id} onClick={() => run(c.id)} disabled={!!running} className={cn('group flex w-full items-start gap-3 rounded-xl border border-transparent px-3 py-2.5 text-left transition-colors hover:border-line hover:bg-surface-2 disabled:opacity-60', result?.title && running === c.id && 'border-accent/40')}>
                      {running === c.id ? <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-accent" /> : <Play className="mt-0.5 size-4 shrink-0 text-faint group-hover:text-accent" />}
                      <div>
                        <div className="text-sm font-medium">{c.label}</div>
                        <div className="text-xs text-faint">{c.description}</div>
                      </div>
                    </button>
                  ))}
                </CardBody>
              </Card>
            </div>
            <div className="min-w-0 space-y-4">
              <LiveNextAction />
              {result ? <ResultView result={result} onClose={() => setResult(null)} /> : <EmptyState icon={Brain} title="Run a command">Choose a command to plan, prioritise or review. Results show the computation behind them, and nothing changes until you apply it.</EmptyState>}
            </div>
          </div>
        </TabsContent>
        <TabsContent value="pending">
          <Pending />
        </TabsContent>
        <TabsContent value="reviews">
          <Reviews />
        </TabsContent>
        <TabsContent value="history">
          <DecisionHistory />
        </TabsContent>
        <TabsContent value="learned">
          <LearnedPanel />
        </TabsContent>
        <TabsContent value="automation">
          <AutomationActivity />
        </TabsContent>
        <TabsContent value="config">
          <Configuration />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* --------------------------- Live next action --------------------------- */

function LiveNextAction() {
  const ctx = useCoreContext();
  const result = useMemo(() => (ctx ? decideNextActions(ctx) : null), [ctx]);
  const [open, setOpen] = useState(false);
  const openTask = useUI((s) => s.openTask);
  if (!result) return null;
  const top = result.recommendations[0];
  const factors = (top?.data.priorityFactors as { factor: string; raw: number; weight: number; contribution: number; note: string }[] | undefined) ?? [];
  return (
    <Card glow>
      <CardHeader title="Next action, live" icon={Zap} subtitle="Recomputed whenever your data changes" action={<Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)}>{open ? 'Hide working' : 'Show working'}</Button>} />
      <CardBody>
        <div className="grid gap-3 md:grid-cols-3">
          {result.recommendations.map((o, i) => (
            <button key={i} onClick={() => o.task && openTask(o.task.id)} className={cn('rounded-xl border p-3 text-left transition-colors hover:border-accent/40', i === 0 ? 'border-accent/40 bg-accent-soft' : 'border-line bg-[#0c121c]')}>
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-faint">
                {o.kind === 'rest' ? <Coffee className="size-3.5" /> : <Zap className="size-3.5" />} Option {i + 1} · {o.score.toFixed(0)}
              </div>
              <div className="mt-1 font-medium">{o.title}</div>
              <div className="mt-1 text-xs text-muted">{formatDuration(o.estimatedMinutes)}</div>
            </button>
          ))}
        </div>
        {open && top && (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-faint">Priority factors (top option)</div>
              {factors.length ? (
                <div className="space-y-2">
                  {factors.map((f) => (
                    <div key={f.factor}>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted">
                          {f.factor} <span className="text-faint">× {f.weight}%</span>
                        </span>
                        <span className="font-mono">
                          {f.raw.toFixed(0)} → +{f.contribution.toFixed(1)}
                        </span>
                      </div>
                      <Progress value={f.raw} className="mt-1" />
                      <div className="mt-0.5 text-[11px] text-faint">{f.note}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">Rest isn’t scored by task priority. Reasons: {top.reasoning.join(' ')}</p>
              )}
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-faint">Decision criteria</div>
                <ul className="space-y-1 text-muted">
                  {Object.entries(top.criteria).map(([k, v]) => (
                    <li key={k} className="flex justify-between">
                      <span>{k}</span>
                      <span className="font-mono">{Math.round(v)}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-faint">Constraints</div>
                <ul className="space-y-1 text-muted">{result.constraints.length ? result.constraints.map((c, i) => <li key={i}>• {c}</li>) : <li>None</li>}</ul>
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-faint">Excluded ({result.rejected.length})</div>
                <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-faint">
                  {result.rejected.map((r, i) => (
                    <li key={i}>
                      <span className="text-muted">{r.title}</span>: {r.reason}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------------- Results -------------------------------- */

function ResultView({ result, onClose }: { result: CommandResult; onClose: () => void }) {
  const navigate = useNavigate();
  const openTask = useUI((s) => s.openTask);
  const goRef = (ref?: { type: string; id: string } | null) => {
    if (!ref) return;
    if (ref.type === 'task') openTask(ref.id);
    else if (ref.type === 'goal') navigate(`/objectives/${ref.id}`);
    else if (ref.type === 'objective') navigate('/objectives');
    else if (ref.type === 'project') navigate(`/projects/${ref.id}`);
    else if (ref.type === 'academicRecord') navigate('/academics');
  };
  return (
    <Card className="animate-rise">
      <CardHeader title={result.title} icon={Sparkles} action={<Button variant="ghost" size="iconSm" onClick={onClose} aria-label="Close result"><X /></Button>} />
      <CardBody className="space-y-5">
        <p className="text-[15px] text-text">{result.summary}</p>
        {result.recommendations && result.recommendations.length > 0 && (
          <div className="grid gap-3 md:grid-cols-2">
            {result.recommendations.map((r) => (
              <RecommendationCard key={r.id} id={r.id} />
            ))}
          </div>
        )}
        {result.proposal && <ProposalView proposal={result.proposal} recommendationId={result.proposalRecommendationId} />}
        {result.sections.map((s) => (
          <div key={s.heading}>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-faint">{s.heading}</div>
            {s.items.length === 0 ? (
              <p className="text-sm text-faint">{s.empty ?? 'None.'}</p>
            ) : (
              <ul className="space-y-1.5">
                {s.items.map((it, i) => (
                  <li key={i}>
                    <button onClick={() => goRef(it.ref)} disabled={!it.ref} className={cn('w-full rounded-lg border px-3 py-2 text-left text-sm', it.tone === 'warning' ? 'border-warning/25 bg-warning/5' : it.tone === 'positive' ? 'border-success/20 bg-success/5' : 'border-line bg-[#0c121c]', it.ref && 'hover:border-accent/40')}>
                      <div>{it.text}</div>
                      {it.detail && <div className="mt-0.5 text-xs text-muted">{it.detail}</div>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

export function ProposalView({ proposal, recommendationId }: { proposal: StoredProposal; recommendationId?: string }) {
  const rec = useLiveQuery(() => (recommendationId ? db.recommendations.get(recommendationId) : undefined), [recommendationId]);
  const days = [...new Set(proposal.blocks.map((b) => localDate(b.start)))].sort();
  const [expanded, setExpanded] = useState<number | null>(null);
  return (
    <div className="rounded-xl border border-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <div className="flex-1 text-sm font-medium">Proposed schedule</div>
        {rec && rec.status === 'pending' && (
          <>
            <Button size="sm" variant="ghost" onClick={() => act(() => respondToRecommendation(rec.id, 'rejected'), 'Proposal discarded')}>
              Discard
            </Button>
            <Button size="sm" variant="primary" onClick={() => act(() => respondToRecommendation(rec.id, 'accepted'), 'Schedule applied to your tasks')}>
              <Check /> Apply schedule
            </Button>
          </>
        )}
        {rec && rec.status !== 'pending' && <Badge tone={rec.status === 'accepted' ? 'success' : 'neutral'}>{rec.status}</Badge>}
      </div>
      {proposal.blocks.length === 0 ? (
        <p className="p-4 text-sm text-muted">No blocks could be placed.</p>
      ) : (
        <div className="divide-y divide-line">
          {days.map((d) => {
            const summary = proposal.days.find((x) => x.date === d);
            return (
              <div key={d} className="px-4 py-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-muted">{formatDate(d, { weekday: 'long', month: 'short', day: 'numeric' })}</span>
                  {summary && (
                    <span className="text-faint">
                      {formatDuration(summary.plannedMinutes)} planned of {formatDuration(summary.freeMinutes)} free{summary.focusCapReached ? ' · daily focus limit reached' : ''}
                    </span>
                  )}
                </div>
                <div className="space-y-1">
                  {proposal.blocks.filter((b) => localDate(b.start) === d).map((b) => {
                    const idx = proposal.blocks.indexOf(b);
                    return (
                      <div key={idx}>
                        <button onClick={() => setExpanded(expanded === idx ? null : idx)} className={cn('flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2', b.afterDeadline && 'text-warning')}>
                          <span className="w-28 shrink-0 font-mono text-xs text-muted">
                            {formatTime(b.start)}–{formatTime(b.end)}
                          </span>
                          <span className="flex-1 truncate text-sm">{b.title}</span>
                          {b.parts > 1 && <Badge>{b.part}/{b.parts}</Badge>}
                          {b.afterDeadline && <Badge tone="warning">late</Badge>}
                        </button>
                        {expanded === idx && (
                          <ul className="mb-2 ml-[124px] space-y-0.5 text-xs text-muted">
                            {b.reasons.map((r, i) => (
                              <li key={i}>• {r}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------------------- Recommendations --------------------------- */

const TYPE_ICON = { next_action: Zap, schedule: CalendarCheck, study_session: Clock, review: FileClock, reschedule: CalendarCheck, rest: Coffee };

export function RecommendationCard({ id }: { id: string }) {
  const r = useLiveQuery(() => db.recommendations.get(id), [id]);
  const [why, setWhy] = useState(false);
  if (!r) return null;
  const Icon = TYPE_ICON[r.type] ?? Sparkles;
  const proposal = r.type === 'schedule' ? (r.data.proposal as StoredProposal | undefined) : undefined;
  return (
    <div className={cn('rounded-xl border p-4', r.status === 'pending' ? 'border-accent/30 bg-accent-soft/30' : 'border-line bg-[#0c121c] opacity-80')}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{r.title}</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge>{r.type.replace('_', ' ')}</Badge>
            <Badge tone={r.source === 'automation' ? 'violet' : 'neutral'}>{r.source}</Badge>
            {r.estimatedMinutes ? <Badge>{formatDuration(r.estimatedMinutes)}</Badge> : null}
            {r.status !== 'pending' && <Badge tone={r.status === 'accepted' ? 'success' : 'neutral'}>{r.status}</Badge>}
          </div>
          <p className="mt-2 text-sm text-muted">{r.reasoning[0]}</p>
          {why && (
            <ul className="mt-2 space-y-0.5 text-xs text-muted">
              {r.reasoning.slice(1).map((x, i) => (
                <li key={i}>• {x}</li>
              ))}
              {r.constraints.map((x, i) => (
                <li key={`c${i}`} className="text-faint">
                  ◦ {x}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-1 text-[11px] text-faint">{relative(r.createdAt)}</div>
        </div>
      </div>
      {proposal && r.status === 'pending' && <div className="mt-3"><ProposalView proposal={proposal} /></div>}
      {r.status === 'pending' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="primary" onClick={() => act(() => respondToRecommendation(r.id, 'accepted'), r.type === 'schedule' ? 'Schedule applied' : r.type === 'study_session' ? 'Study session added to your plan' : 'Accepted')}>
            <Check /> {r.type === 'schedule' ? 'Apply' : 'Accept'}
          </Button>
          <Button size="sm" onClick={() => act(() => respondToRecommendation(r.id, 'postponed', { until: new Date(Date.now() + 24 * 3600000) }), 'Postponed for a day')}>
            <AlarmClock /> Postpone
          </Button>
          <Button size="sm" variant="ghost" onClick={() => act(() => respondToRecommendation(r.id, 'rejected'), 'Rejected')}>
            <X /> Reject
          </Button>
          <Button size="sm" variant="link" onClick={() => setWhy((w) => !w)}>
            {why ? 'Less' : 'Why?'}
          </Button>
        </div>
      )}
    </div>
  );
}

function Pending() {
  const recs = useLiveQuery(() => db.recommendations.where('status').equals('pending').filter((r) => r.type !== 'next_action' && r.type !== 'rest').reverse().sortBy('createdAt'), []) ?? [];
  const postponed = useLiveQuery(() => db.recommendations.where('status').equals('postponed').toArray(), []) ?? [];
  const due = postponed.filter((r) => r.postponedUntil && new Date(r.postponedUntil) <= new Date());
  return (
    <div className="space-y-4">
      {due.length > 0 && (
        <Card className="p-4">
          <div className="mb-2 text-sm font-medium">Postponed suggestions ready again</div>
          {due.map((r) => (
            <div key={r.id} className="flex items-center gap-2 py-1 text-sm">
              <span className="flex-1">{r.title}</span>
              <Button size="sm" onClick={() => db.recommendations.update(r.id, { status: 'pending', postponedUntil: null })}>
                <Undo2 /> Restore
              </Button>
            </div>
          ))}
        </Card>
      )}
      {recs.length === 0 ? (
        <EmptyState icon={ListChecks} title="No pending suggestions">Schedules, study sessions and reviews suggested by commands or automations wait here for your decision.</EmptyState>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {recs.map((r) => (
            <RecommendationCard key={r.id} id={r.id} />
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Reviews ------------------------------- */

function Reviews() {
  const reviews = useLiveQuery(() => db.weeklyReviews.orderBy('weekStart').reverse().toArray(), []) ?? [];
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" disabled={busy} onClick={async () => { setBusy(true); await act(() => generateWeeklyReview(), 'Review for this week updated'); setBusy(false); }}>
          <RotateCcw /> Generate this week
        </Button>
        <Button size="sm" disabled={busy} onClick={async () => { setBusy(true); await act(() => generateWeeklyReview(new Date(), { previousWeek: true }), 'Review for last week generated'); setBusy(false); }}>
          Last week
        </Button>
      </div>
      {reviews.length === 0 ? <EmptyState icon={CalendarCheck} title="No reviews yet">Weekly reviews summarise what you actually recorded: completions, focus time, milestones, sessions and what needs attention.</EmptyState> : reviews.map((r) => <ReviewCard key={r.id} review={r} />)}
    </div>
  );
}

const STAT_LABELS: Record<string, string> = {
  tasksCompleted: 'Tasks completed',
  focusMinutes: 'Logged minutes',
  studyMinutes: 'Study minutes',
  athleticSessions: 'Athletic sessions',
  athleticMinutes: 'Athletic minutes',
  games: 'Games',
  milestonesCompleted: 'Milestones',
  skillsMastered: 'Skills mastered',
  journalEntries: 'Journal entries',
  deadlinesInWeek: 'Deadlines',
  deadlinesMetOnTime: 'Met on time',
  estimateRatio: 'Actual ÷ estimate',
};

function ReviewCard({ review }: { review: WeeklyReview }) {
  const [notes, setNotes] = useState(review.userNotes);
  return (
    <Card>
      <CardHeader title={`Week of ${formatDate(review.weekStart, { month: 'long', day: 'numeric' })}`} icon={CalendarCheck} subtitle={`Generated ${formatDateTime(review.createdAt)}`} />
      <CardBody className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {Object.entries(review.stats).map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line bg-[#0c121c] px-3 py-2">
              <div className="font-display text-lg font-semibold">{v}</div>
              <div className="text-[10px] uppercase tracking-wider text-faint">{STAT_LABELS[k] ?? k}</div>
            </div>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-success">Highlights</div>
            <ul className="space-y-1 text-sm text-muted">{review.highlights.length ? review.highlights.map((h, i) => <li key={i}>• {h}</li>) : <li className="text-faint">Nothing recorded.</li>}</ul>
          </div>
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-warning">Needs attention</div>
            <ul className="space-y-1 text-sm text-muted">{review.concerns.length ? review.concerns.map((h, i) => <li key={i}>• {h}</li>) : <li className="text-faint">Nothing flagged.</li>}</ul>
          </div>
        </div>
        <Field label="Your reflections">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== review.userNotes && db.weeklyReviews.update(review.id, { userNotes: notes })} placeholder="What will you change next week?" />
        </Field>
      </CardBody>
    </Card>
  );
}

/* ------------------------------- History -------------------------------- */

function DecisionHistory() {
  const logs = useLiveQuery(() => db.decisionLogs.orderBy('at').reverse().limit(100).toArray(), []) ?? [];
  const recs = useLiveQuery(() => db.recommendations.orderBy('createdAt').reverse().filter((r) => r.status !== 'pending' && r.status !== 'expired').limit(60).toArray(), []) ?? [];
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Engine runs" icon={History} subtitle="What was computed, with inputs and outputs" />
        <CardBody>
          {logs.length === 0 ? (
            <EmptyState compact icon={History} title="No decisions yet" />
          ) : (
            <div className="space-y-1">
              {logs.map((l) => (
                <div key={l.id} className="rounded-lg border border-line">
                  <button onClick={() => setOpen(open === l.id ? null : l.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm">
                    <Badge tone="accent">{l.engine}</Badge>
                    <span className="flex-1 truncate">{l.command}</span>
                    <span className="text-xs text-faint">{relative(l.at)}</span>
                  </button>
                  {open === l.id && (
                    <div className="space-y-2 border-t border-line px-3 py-2 text-xs text-muted">
                      <div>{l.summary}</div>
                      {l.explanation.length > 0 && <ul className="space-y-0.5">{l.explanation.map((e, i) => <li key={i}>• {e}</li>)}</ul>}
                      <pre className="max-h-48 overflow-auto rounded-lg bg-[#0b1019] p-2 text-[10px] text-faint">{JSON.stringify({ inputs: l.inputs, outputs: l.outputs }, null, 2)}</pre>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Your responses" icon={Check} subtitle="Accepted, rejected, postponed and overridden recommendations" />
        <CardBody>
          {recs.length === 0 ? (
            <EmptyState compact icon={Check} title="No responses yet" />
          ) : (
            <div className="space-y-1">
              {recs.map((r: Recommendation) => (
                <div key={r.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm">
                  <Badge tone={r.status === 'accepted' ? 'success' : r.status === 'rejected' ? 'danger' : 'neutral'}>{r.status}</Badge>
                  <span className="flex-1 truncate">{r.title}</span>
                  <span className="text-xs text-faint">{relative(r.respondedAt ?? r.updatedAt)}</span>
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

/* ------------------------------- Learned -------------------------------- */

export function LearnedPanel() {
  const learned = useLiveQuery(() => db.learnedPreferences.toArray(), []) ?? [];
  const prefs = useLiveQuery(() => db.preferences.get('prefs'), []);
  const [edit, setEdit] = useState<string | null>(null);
  const [val, setVal] = useState('');
  if (!prefs) return null;
  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-4">
          <Switch checked={prefs.learning.enabled} onCheckedChange={(v) => updatePrefs({ learning: { ...prefs.learning, enabled: v } })} label="Adaptive learning on" />
          <span className="text-xs text-faint">
            EWMA α = {prefs.learning.alpha} · needs {prefs.learning.minObservations} observations · adjustments bounded to ×{prefs.learning.maxAdjustRatio}. Explicit values you set override inferred ones.
          </span>
          <div className="flex-1" />
          <Button size="sm" variant="danger" onClick={() => act(() => db.learnedPreferences.clear(), 'All learned values reset')} disabled={!learned.length}>
            <RotateCcw /> Reset all
          </Button>
        </div>
      </Card>
      {learned.length === 0 ? (
        <EmptyState icon={Lightbulb} title="Nothing learned yet">Complete tasks with an estimate and actual time, and respond to recommendations. GODSPEED only learns from what you record.</EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {learned.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label)).map((l) => (
            <Card key={l.key} className="p-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{l.label}</span>
                    <Badge tone={l.source === 'explicit' ? 'accent' : 'neutral'}>{l.source === 'explicit' ? 'set by you' : l.kind}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">{describePreference(l, prefs.learning.minObservations)}</p>
                </div>
                <Switch checked={l.enabled} onCheckedChange={(v) => db.learnedPreferences.update(l.key, { enabled: v })} />
              </div>
              {edit === l.key ? (
                <div className="mt-3 flex gap-2">
                  <Input value={val} onChange={(e) => setVal(e.target.value)} className="h-8" type="number" step="0.05" aria-label="Value" />
                  <Button size="sm" variant="primary" onClick={() => { const n = Number(val); if (Number.isFinite(n)) void db.learnedPreferences.update(l.key, { value: n, source: 'explicit', updatedAt: new Date().toISOString() }); setEdit(null); }}>
                    Save
                  </Button>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {(l.kind === 'duration' || l.kind === 'hours') && (
                    <Button size="sm" variant="ghost" onClick={() => { setEdit(l.key); setVal(String(l.value)); }}>
                      Set value {l.kind === 'duration' ? '(× multiplier)' : '(hour 0–23)'}
                    </Button>
                  )}
                  {l.source === 'explicit' && (
                    <Button size="sm" variant="ghost" onClick={() => db.learnedPreferences.update(l.key, { source: 'inferred', value: l.kind === 'duration' ? l.stats.ratioEwma ?? 1 : l.value })}>
                      Back to inferred
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => db.learnedPreferences.delete(l.key)}>
                    Reset
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Automation ------------------------------ */

function AutomationActivity() {
  const ex = useLiveQuery(() => db.automationExecutions.orderBy('at').reverse().limit(50).toArray(), []) ?? [];
  return (
    <Card>
      <CardHeader title="Automation activity" icon={Workflow} action={<Link to="/automation" className="text-xs text-accent hover:underline">Manage rules →</Link>} />
      <CardBody>
        {ex.length === 0 ? (
          <EmptyState compact icon={Workflow} title="No automation runs yet" />
        ) : (
          <div className="space-y-1">
            {ex.map((e) => (
              <div key={e.id} className="flex items-start gap-3 rounded-lg px-2 py-2 text-sm">
                <Badge tone={e.status === 'success' || e.status === 'approved' ? 'success' : e.status === 'pending_approval' ? 'warning' : e.status === 'failed' ? 'danger' : 'neutral'}>{e.status.replace('_', ' ')}</Badge>
                <div className="min-w-0 flex-1">
                  <div>{e.ruleName}</div>
                  <div className="text-xs text-muted">{e.details.join(' ')}</div>
                </div>
                <span className="shrink-0 text-xs text-faint">{relative(e.at)}</span>
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/* ---------------------------- Configuration ----------------------------- */

export function Configuration() {
  const prefs = useLiveQuery(() => db.preferences.get('prefs'), []);
  if (!prefs) return null;
  const w = prefs.priorityWeights;
  const norm = normaliseWeights(w);
  const setW = (k: keyof PriorityWeights, v: number) => updatePrefs({ priorityWeights: { ...w, [k]: v } });
  const p = prefs.planning;
  const setP = (patch: Partial<typeof p>) => updatePrefs({ planning: { ...p, ...patch } });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Priority weights" icon={Zap} subtitle="Normalised to 100%. Changes re-rank everything immediately." action={<Button size="sm" variant="ghost" onClick={() => updatePrefs({ priorityWeights: { ...DEFAULT_WEIGHTS } })}>Defaults</Button>} />
        <CardBody className="space-y-4">
          {(Object.keys(FACTOR_LABELS) as (keyof PriorityWeights)[]).map((k) => (
            <div key={k}>
              <div className="flex justify-between text-sm">
                <label htmlFor={`w-${k}`}>{FACTOR_LABELS[k]}</label>
                <span className="font-mono text-accent">{Math.round(norm[k] * 100)}%</span>
              </div>
              <input id={`w-${k}`} type="range" min={0} max={50} value={w[k]} onChange={(e) => setW(k, Number(e.target.value))} className="mt-1 w-full accent-[var(--color-accent)]" />
            </div>
          ))}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Planning engine" icon={CalendarCheck} />
        <CardBody className="grid grid-cols-2 gap-3">
          <Field label="Day starts">
            <Input type="time" value={p.dayStart} onChange={(e) => setP({ dayStart: e.target.value })} />
          </Field>
          <Field label="Day ends">
            <Input type="time" value={p.dayEnd} onChange={(e) => setP({ dayEnd: e.target.value })} />
          </Field>
          <Field label="Default task length (min)">
            <Input type="number" min={5} value={p.defaultTaskMinutes} onChange={(e) => setP({ defaultTaskMinutes: Math.max(5, Number(e.target.value)) })} />
          </Field>
          <Field label="Buffer between blocks (min)">
            <Input type="number" min={0} value={p.bufferMinutes} onChange={(e) => setP({ bufferMinutes: Math.max(0, Number(e.target.value)) })} />
          </Field>
          <Field label="Minimum split block (min)">
            <Input type="number" min={10} value={p.minBlockMinutes} onChange={(e) => setP({ minBlockMinutes: Math.max(10, Number(e.target.value)) })} />
          </Field>
          <Field label="Max focused minutes / day">
            <Input type="number" min={30} value={p.maxFocusMinutesPerDay} onChange={(e) => setP({ maxFocusMinutesPerDay: Math.max(30, Number(e.target.value)) })} />
          </Field>
          <Field label="Deadline horizon (days)">
            <Input type="number" min={1} value={p.deadlineHorizonDays} onChange={(e) => setP({ deadlineHorizonDays: Math.max(1, Number(e.target.value)) })} />
          </Field>
          <div className="col-span-2 space-y-3 pt-1">
            <Switch checked={p.allowSplitting} onCheckedChange={(v) => setP({ allowSplitting: v })} label="Allow splitting long tasks" />
            <Switch checked={p.preferMornings} onCheckedChange={(v) => setP({ preferMornings: v })} label="Prefer mornings for high-energy work" />
          </div>
        </CardBody>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader title="Adaptive learning" icon={Lightbulb} />
        <CardBody className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-4">
            <Switch checked={prefs.learning.enabled} onCheckedChange={(v) => updatePrefs({ learning: { ...prefs.learning, enabled: v } })} label="Learn from my history" />
          </div>
          <Field label="Smoothing α" hint="Weight of the newest observation">
            <Input type="number" step="0.05" min={0.05} max={0.9} value={prefs.learning.alpha} onChange={(e) => updatePrefs({ learning: { ...prefs.learning, alpha: Math.min(0.9, Math.max(0.05, Number(e.target.value))) } })} />
          </Field>
          <Field label="Minimum observations">
            <Input type="number" min={1} value={prefs.learning.minObservations} onChange={(e) => updatePrefs({ learning: { ...prefs.learning, minObservations: Math.max(1, Number(e.target.value)) } })} />
          </Field>
          <Field label="Max adjustment (×)">
            <Input type="number" step="0.1" min={1.1} max={4} value={prefs.learning.maxAdjustRatio} onChange={(e) => updatePrefs({ learning: { ...prefs.learning, maxAdjustRatio: Math.min(4, Math.max(1.1, Number(e.target.value))) } })} />
          </Field>
        </CardBody>
      </Card>
    </div>
  );
}
