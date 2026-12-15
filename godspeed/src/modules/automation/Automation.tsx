import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, CircleSlash, Copy, FlaskConical, History, Pencil, Plus, ShieldCheck, Trash2, Workflow, X, Zap } from 'lucide-react';
import { db } from '@/db/db';
import type { ActionType, AutomationAction, AutomationExecution, AutomationRule, Condition, ConditionOperator, TriggerType } from '@/db/types';
import { ACTION_LABELS, MAX_CHAIN_DEPTH, MAX_EXECUTIONS_PER_MINUTE, TRIGGER_FIELDS, TRIGGER_LABELS, describeCondition, needsApproval, ruleTemplates } from '@/core/engines/automation';
import { deleteRule, dryRunRule, resolvePending, saveRule } from '@/core/automationRuntime';
import { act, useUI } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { Badge, Button, Card, CardBody, CardHeader, Chip, Dialog, EmptyState, Field, Input, PageHeader, Select, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';
import { uid } from '@/lib/id';
import { formatDateTime, relative, WEEKDAY_SHORT } from '@/lib/time';

type Draft = Pick<AutomationRule, 'name' | 'description' | 'enabled' | 'trigger' | 'condition' | 'actions' | 'cooldownMinutes'> & { id?: string };
const OPS: { v: ConditionOperator; label: string }[] = [
  { v: 'eq', label: '=' },
  { v: 'neq', label: '≠' },
  { v: 'gt', label: '>' },
  { v: 'gte', label: '≥' },
  { v: 'lt', label: '<' },
  { v: 'lte', label: '≤' },
  { v: 'contains', label: 'contains' },
  { v: 'exists', label: 'is set' },
];
const STATUS_TONE: Record<AutomationExecution['status'], 'success' | 'neutral' | 'warning' | 'danger' | 'accent'> = { success: 'success', skipped: 'neutral', pending_approval: 'warning', approved: 'success', declined: 'neutral', failed: 'danger' };

function useAutomationData() {
  return useLiveQuery(async () => {
    const [rules, executions, milestones] = await Promise.all([db.automationRules.toArray(), db.automationExecutions.orderBy('at').reverse().limit(200).toArray(), db.milestones.toArray()]);
    return { rules, executions, milestones };
  });
}

export function Automation() {
  const data = useAutomationData();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<{ open: boolean; draft?: Draft }>({ open: false });
  const tab = params.get('tab') ?? 'rules';
  if (!data) return null;
  const pending = data.executions.filter((e) => e.status === 'pending_approval');
  const setTab = (v: string) => {
    params.set('tab', v);
    setParams(params, { replace: true });
  };
  const blank = (): Draft => ({ name: '', description: '', enabled: true, trigger: { type: 'task.completed', params: {} }, condition: null, actions: [{ id: uid(), type: 'notify', params: { title: 'Done: {{title}}', body: '' } }], cooldownMinutes: 0 });

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="12 · Automation"
        title="Automation"
        subtitle="When something happens, check conditions, then act. Rules run on this device while GODSPEED is open, and catch up on missed time triggers when you return."
        actions={<Button variant="primary" size="sm" onClick={() => setEditing({ open: true, draft: blank() })}><Plus /> Rule</Button>}
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="rules"><Workflow /> Rules</TabsTrigger>
          <TabsTrigger value="templates"><Copy /> Templates</TabsTrigger>
          <TabsTrigger value="approvals"><ShieldCheck /> Approvals {pending.length > 0 && <Badge tone="warning">{pending.length}</Badge>}</TabsTrigger>
          <TabsTrigger value="history"><History /> History</TabsTrigger>
        </TabsList>
        <TabsContent value="rules">
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0 space-y-3">
              {data.rules.length === 0 && (
                <EmptyState icon={Workflow} title="No rules yet" action={<Button onClick={() => setTab('templates')}><Copy /> Start from a template</Button>}>
                  Rules react to tasks, deadlines, calendar changes, milestones, skills, project inactivity and scheduled reviews.
                </EmptyState>
              )}
              {data.rules.map((r) => <RuleCard key={r.id} rule={r} executions={data.executions.filter((e) => e.ruleId === r.id)} onEdit={() => setEditing({ open: true, draft: { ...r } })} />)}
            </div>
            <Card className="h-fit">
              <CardHeader title="Safety" icon={ShieldCheck} />
              <CardBody className="space-y-2 text-[12px] text-muted">
                <p><span className="text-text">Loop protection:</span> a chain of automations triggering each other stops at depth {MAX_CHAIN_DEPTH}.</p>
                <p><span className="text-text">No duplicates:</span> a rule runs once per subject (for example once per deadline), even across restarts.</p>
                <p><span className="text-text">Circuit breaker:</span> at most {MAX_EXECUTIONS_PER_MINUTE} runs per minute.</p>
                <p><span className="text-text">Approval:</span> actions that change progress records wait for you. Any action can be set to ask first.</p>
                <p><span className="text-text">Schedules:</span> automations only suggest schedules; nothing moves until you apply it.</p>
                <p><span className="text-text">Limits:</span> there is no background execution while the app is closed. Time triggers are checked every minute while open and when it starts.</p>
              </CardBody>
            </Card>
          </div>
        </TabsContent>
        <TabsContent value="templates">
          <div className="grid gap-3 md:grid-cols-2">
            {ruleTemplates().map((t) => {
              const exists = data.rules.some((r) => r.name === t.name);
              return (
                <Card key={t.name}>
                  <CardBody className="space-y-2">
                    <div className="flex items-center gap-2"><Zap className="size-4 text-accent" /><span className="font-medium">{t.name}</span>{exists && <Badge tone="success">added</Badge>}</div>
                    <p className="text-[13px] text-muted">{t.description}</p>
                    <RuleSummary rule={t} />
                    <div className="flex gap-2 pt-1">
                      <Button size="sm" variant="primary" onClick={() => void act(() => saveRule({ ...t }), 'Rule added')}><Plus /> Add</Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing({ open: true, draft: { ...t, actions: t.actions.map((a) => ({ ...a, id: uid() })) } })}><Pencil /> Customise first</Button>
                    </div>
                  </CardBody>
                </Card>
              );
            })}
          </div>
        </TabsContent>
        <TabsContent value="approvals">
          {pending.length === 0 ? (
            <EmptyState compact icon={ShieldCheck} title="Nothing waiting for approval" />
          ) : (
            <div className="space-y-2">
              {pending.map((e) => (
                <Card key={e.id}>
                  <CardBody className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{e.ruleName}</span><Badge tone="warning">waiting</Badge><span className="text-[11px] text-faint">{formatDateTime(e.at)}</span></div>
                    <ul className="text-[12px] text-muted">{e.details.map((d, i) => <li key={i}>• {d}</li>)}</ul>
                    <div className="text-[12px]">Will run: {e.pendingActions.map((a) => ACTION_LABELS[a.type]).join(', ')}</div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="primary" onClick={() => void act(() => resolvePending(e.id, true), 'Approved')}><Check /> Approve</Button>
                      <Button size="sm" onClick={() => void act(() => resolvePending(e.id, false), 'Declined')}><X /> Decline</Button>
                    </div>
                  </CardBody>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
        <TabsContent value="history"><HistoryList executions={data.executions} /></TabsContent>
      </Tabs>
      <Dialog open={editing.open} onOpenChange={(o) => setEditing({ open: o })} title={editing.draft?.id ? 'Edit rule' : 'New rule'} wide>
        {editing.open && editing.draft && <RuleBuilder initial={editing.draft} milestones={data.milestones} onDone={() => setEditing({ open: false })} />}
      </Dialog>
    </div>
  );
}

function RuleSummary({ rule }: { rule: Pick<AutomationRule, 'trigger' | 'condition' | 'actions' | 'cooldownMinutes'> }) {
  const p = rule.trigger.params;
  const triggerDetail =
    rule.trigger.type === 'deadline.approaching' ? ` within ${p.withinHours ?? 48} h (${p.scope ?? 'any'})` : rule.trigger.type === 'project.inactive' ? ` for ${p.days ?? 14} days` : rule.trigger.type === 'review.scheduled' ? ` (${WEEKDAY_SHORT[Number(p.weekday ?? 0)]} ${p.time ?? '18:00'})` : '';
  return (
    <div className="space-y-0.5 rounded-lg bg-bg/50 p-2 font-mono text-[11px] leading-relaxed">
      <div><span className="text-accent">WHEN</span> {TRIGGER_LABELS[rule.trigger.type].toLowerCase()}{triggerDetail}</div>
      <div><span className="text-violet">IF</span> {describeCondition(rule.condition)}</div>
      <div><span className="text-success">THEN</span> {rule.actions.map((a) => `${ACTION_LABELS[a.type].toLowerCase()}${needsApproval(a) ? ' (asks first)' : ''}`).join(', then ')}</div>
      {rule.cooldownMinutes > 0 && <div className="text-faint">cooldown {rule.cooldownMinutes} min</div>}
    </div>
  );
}

function RuleCard({ rule, executions, onEdit }: { rule: AutomationRule; executions: AutomationExecution[]; onEdit: () => void }) {
  const [test, setTest] = useState<{ label: string; matches: boolean }[] | null>(null);
  const last = executions[0];
  return (
    <Card className={cn(!rule.enabled && 'opacity-70')}>
      <CardBody className="space-y-2">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="font-medium">{rule.name}</div>
            {rule.description && <p className="text-[13px] text-muted">{rule.description}</p>}
          </div>
          <Switch checked={rule.enabled} onCheckedChange={(v) => void act(() => saveRule({ ...rule, enabled: v }), v ? 'Rule enabled' : 'Rule paused')} label={<span className="sr-only">Enabled</span>} />
        </div>
        <RuleSummary rule={rule} />
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
          <span>{rule.lastRunAt ? `Last ran ${relative(rule.lastRunAt)}` : 'Has not run yet'}</span>
          {last && <Badge tone={STATUS_TONE[last.status]}>{last.status.replace('_', ' ')}</Badge>}
          <span className="flex-1" />
          <Button size="sm" variant="ghost" onClick={async () => setTest((await act(() => dryRunRule(rule))) ?? [])}><FlaskConical /> Test</Button>
          <Button size="sm" variant="ghost" onClick={onEdit}><Pencil /> Edit</Button>
          <Button size="iconSm" variant="ghost" aria-label="Delete rule" onClick={async () => { if (await confirmAction({ title: `Delete “${rule.name}”?`, body: 'Its history is kept.', confirmLabel: 'Delete', danger: true })) await act(() => deleteRule(rule.id), 'Rule deleted'); }}><Trash2 /></Button>
        </div>
        {test && (
          <div className="rounded-lg border border-line p-2 text-[12px]">
            <div className="mb-1 flex items-center justify-between text-faint"><span>Dry run: nothing was changed</span><button aria-label="Close test" onClick={() => setTest(null)}><X className="size-3.5" /></button></div>
            {test.length === 0 ? <p className="text-muted">No current subjects for this trigger. Event triggers can only be tested on tasks; others run when their event happens.</p> : test.map((t, i) => (
              <div key={i} className="flex items-center gap-2">{t.matches ? <Check className="size-3.5 text-success" /> : <CircleSlash className="size-3.5 text-faint" />}<span className={cn(!t.matches && 'text-muted')}>{t.label}</span><span className="text-faint">{t.matches ? 'would run' : 'condition not met'}</span></div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function HistoryList({ executions }: { executions: AutomationExecution[] }) {
  const [filter, setFilter] = useState<AutomationExecution['status'] | 'all'>('all');
  const list = executions.filter((e) => filter === 'all' || e.status === filter);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {(['all', 'success', 'skipped', 'pending_approval', 'approved', 'declined', 'failed'] as const).map((s) => <Chip key={s} active={filter === s} onClick={() => setFilter(s)}>{s.replace('_', ' ')}</Chip>)}
      </div>
      {list.length === 0 ? <EmptyState compact icon={History} title="No runs" /> : (
        <Card>
          <CardBody className="divide-y divide-line/60 py-1">
            {list.map((e) => (
              <div key={e.id} className="py-2 text-[12px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-36 text-faint">{formatDateTime(e.at)}</span>
                  <span className="font-medium">{e.ruleName}</span>
                  <Badge tone={STATUS_TONE[e.status]}>{e.status.replace('_', ' ')}</Badge>
                  {e.catchUp && <Badge tone="violet">catch-up</Badge>}
                  {e.depth > 0 && <Badge tone="neutral">chain depth {e.depth}</Badge>}
                </div>
                <ul className="mt-0.5 pl-36 text-muted max-sm:pl-0">{e.details.map((d, i) => <li key={i}>{d}</li>)}</ul>
              </div>
            ))}
          </CardBody>
        </Card>
      )}
    </div>
  );
}

/* ---------------------------- Rule builder ---------------------------- */

function RuleBuilder({ initial, milestones, onDone }: { initial: Draft; milestones: { id: string; title: string; criteria: { type: string } }[]; onDone: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const fields = TRIGGER_FIELDS[d.trigger.type];
  const tp = d.trigger.params;
  const setTP = (k: string, v: string | number | boolean | null) => setD({ ...d, trigger: { ...d.trigger, params: { ...tp, [k]: v } } });
  const root: Group = d.condition && (d.condition.kind === 'and' || d.condition.kind === 'or') ? d.condition : { kind: 'and', children: d.condition ? [d.condition] : [] };
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!d.actions.length) {
          useUI.getState().toast({ title: 'Add at least one action', tone: 'error' });
          return;
        }
        const cond = root.children.length === 0 ? null : root;
        const ok = await act(() => saveRule({ ...d, condition: cond }).then(() => true), 'Rule saved');
        if (ok) onDone();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><Input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="e.g. Exam prep nudge" /></Field>
        <Field label="Cooldown (minutes)" hint="Minimum time between runs. 0 = none."><Input type="number" min={0} value={d.cooldownMinutes} onChange={(e) => setD({ ...d, cooldownMinutes: Math.max(0, Number(e.target.value)) })} /></Field>
      </div>
      <Field label="Description"><Textarea rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>

      <section className="rounded-xl border border-accent/25 bg-accent/5 p-3">
        <div className="mb-2 text-[11px] font-semibold tracking-wider text-accent uppercase">When</div>
        <div className="flex flex-wrap gap-2">
          <Select className="w-auto" value={d.trigger.type} onChange={(e) => setD({ ...d, trigger: { type: e.target.value as TriggerType, params: {} }, condition: null })} aria-label="Trigger">
            {(Object.keys(TRIGGER_LABELS) as TriggerType[]).map((t) => <option key={t} value={t}>{TRIGGER_LABELS[t]}</option>)}
          </Select>
          {d.trigger.type === 'deadline.approaching' && (
            <>
              <label className="flex items-center gap-1.5 text-[12px] text-muted">within <Input className="h-9 w-20" type="number" min={1} value={Number(tp.withinHours ?? 48)} onChange={(e) => setTP('withinHours', Number(e.target.value))} aria-label="Hours" /> hours</label>
              <Select className="w-auto" value={String(tp.scope ?? 'any')} onChange={(e) => setTP('scope', e.target.value)} aria-label="Scope">
                <option value="any">Tasks and academics</option>
                <option value="task">Tasks only</option>
                <option value="academic">Assignments and exams only</option>
              </Select>
            </>
          )}
          {d.trigger.type === 'project.inactive' && <label className="flex items-center gap-1.5 text-[12px] text-muted">no activity for <Input className="h-9 w-20" type="number" min={1} value={Number(tp.days ?? 14)} onChange={(e) => setTP('days', Number(e.target.value))} aria-label="Days" /> days</label>}
          {d.trigger.type === 'review.scheduled' && (
            <>
              <Select className="w-auto" value={Number(tp.weekday ?? 0)} onChange={(e) => setTP('weekday', Number(e.target.value))} aria-label="Weekday">
                {WEEKDAY_SHORT.map((w, i) => <option key={i} value={i}>{w}</option>)}
              </Select>
              <Input className="h-9 w-28" type="time" value={String(tp.time ?? '18:00')} onChange={(e) => setTP('time', e.target.value)} aria-label="Time" />
            </>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-violet/25 bg-violet/5 p-3">
        <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold tracking-wider text-violet uppercase">If <span className="font-normal tracking-normal text-faint normal-case">(leave empty to always run)</span></div>
        <ConditionGroup node={root} fields={fields} onChange={(c) => setD({ ...d, condition: c })} depth={0} />
        <p className="mt-2 font-mono text-[11px] text-faint">{describeCondition(root.children.length === 0 ? null : root)}</p>
      </section>

      <section className="rounded-xl border border-success/25 bg-success/5 p-3">
        <div className="mb-2 text-[11px] font-semibold tracking-wider text-success uppercase">Then</div>
        <div className="space-y-2">
          {d.actions.map((a, i) => (
            <ActionEditor
              key={a.id}
              action={a}
              index={i}
              milestones={milestones}
              fields={fields.map((f) => f.field)}
              onChange={(na) => setD({ ...d, actions: d.actions.map((x, j) => (j === i ? na : x)) })}
              onRemove={() => setD({ ...d, actions: d.actions.filter((_, j) => j !== i) })}
            />
          ))}
          <Button size="sm" variant="link" onClick={() => setD({ ...d, actions: [...d.actions, { id: uid(), type: 'notify', params: {} }] })}><Plus /> Action</Button>
        </div>
      </section>

      <div className="flex items-center justify-between">
        <Switch checked={d.enabled} onCheckedChange={(v) => setD({ ...d, enabled: v })} label="Enabled" />
        <Button variant="primary" type="submit" disabled={!d.name.trim()}>Save rule</Button>
      </div>
    </form>
  );
}

type Group = Extract<Condition, { kind: 'and' | 'or' }>;

function ConditionGroup({ node, fields, onChange, depth }: { node: Group; fields: (typeof TRIGGER_FIELDS)[TriggerType]; onChange: (c: Group) => void; depth: number }) {
  const set = (children: Condition[]) => onChange({ ...node, children });
  const newCompare = (): Condition => ({ kind: 'compare', field: fields[0]?.field ?? 'title', op: 'eq', value: '' });
  return (
    <div className={cn('space-y-1.5', depth > 0 && 'rounded-lg border border-line p-2')}>
      {node.children.length > 1 && (
        <div className="flex items-center gap-1.5 text-[11px] text-muted">
          Match
          <Select className="h-7 w-auto text-[12px]" value={node.kind} onChange={(e) => onChange({ ...node, kind: e.target.value as 'and' | 'or' })} aria-label="Group operator">
            <option value="and">all (AND)</option>
            <option value="or">any (OR)</option>
          </Select>
          of these
        </div>
      )}
      {node.children.map((c, i) => {
        const negated = c.kind === 'not';
        const inner = negated ? c.child : c;
        const replace = (n: Condition) => set(node.children.map((x, j) => (j === i ? (negated ? { kind: 'not', child: n } : n) : x)));
        return (
          <div key={i} className="flex flex-wrap items-start gap-1.5">
            <Chip active={negated} onClick={() => set(node.children.map((x, j) => (j === i ? (negated ? inner : { kind: 'not', child: x }) : x)))}>NOT</Chip>
            {inner.kind === 'compare' ? (
              <CompareEditor c={inner} fields={fields} onChange={replace} />
            ) : inner.kind === 'and' || inner.kind === 'or' ? (
              <div className="min-w-0 flex-1"><ConditionGroup node={inner} fields={fields} onChange={replace} depth={depth + 1} /></div>
            ) : null}
            <Button size="iconSm" variant="ghost" aria-label="Remove condition" onClick={() => set(node.children.filter((_, j) => j !== i))}><X /></Button>
          </div>
        );
      })}
      <div className="flex gap-2">
        <Button size="sm" variant="link" onClick={() => set([...node.children, newCompare()])}><Plus /> Condition</Button>
        {depth < 2 && <Button size="sm" variant="link" onClick={() => set([...node.children, { kind: node.kind === 'and' ? 'or' : 'and', children: [newCompare()] }])}><Plus /> Group</Button>}
      </div>
    </div>
  );
}

function CompareEditor({ c, fields, onChange }: { c: Extract<Condition, { kind: 'compare' }>; fields: (typeof TRIGGER_FIELDS)[TriggerType]; onChange: (c: Condition) => void }) {
  const f = fields.find((x) => x.field === c.field);
  return (
    <div className="flex flex-wrap gap-1.5">
      <Select className="h-8 w-auto text-[12px]" value={c.field} onChange={(e) => { const nf = fields.find((x) => x.field === e.target.value); onChange({ ...c, field: e.target.value, value: nf?.type === 'boolean' ? true : nf?.type === 'number' ? 0 : '' }); }} aria-label="Field">
        {fields.map((x) => <option key={x.field} value={x.field}>{x.label}</option>)}
        {!f && <option value={c.field}>{c.field}</option>}
      </Select>
      <Select className="h-8 w-auto text-[12px]" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as ConditionOperator })} aria-label="Operator">
        {OPS.filter((o) => f?.type === 'number' ? o.v !== 'contains' : f?.type === 'boolean' ? ['eq', 'neq', 'exists'].includes(o.v) : !['gt', 'gte', 'lt', 'lte'].includes(o.v)).map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
      </Select>
      {c.op !== 'exists' && (f?.type === 'boolean' ? (
        <Select className="h-8 w-auto text-[12px]" value={String(c.value)} onChange={(e) => onChange({ ...c, value: e.target.value === 'true' })} aria-label="Value"><option value="true">true</option><option value="false">false</option></Select>
      ) : (
        <Input className="h-8 w-36 text-[12px]" type={f?.type === 'number' ? 'number' : 'text'} value={String(c.value ?? '')} onChange={(e) => onChange({ ...c, value: f?.type === 'number' ? Number(e.target.value) : e.target.value })} aria-label="Value" />
      ))}
    </div>
  );
}

const ACTION_PARAMS: Partial<Record<ActionType, { key: string; label: string; type: 'text' | 'number' | 'boolean'; placeholder?: string }[]>> = {
  'task.create': [
    { key: 'title', label: 'Title', type: 'text', placeholder: 'Follow up: {{title}}' },
    { key: 'estimateMinutes', label: 'Estimate (min)', type: 'number' },
    { key: 'importance', label: 'Importance 1–5', type: 'number' },
    { key: 'category', label: 'Category', type: 'text', placeholder: 'defaults to the subject’s' },
    { key: 'deadlineOffsetHours', label: 'Due in (hours)', type: 'number' },
  ],
  notify: [
    { key: 'title', label: 'Title', type: 'text', placeholder: 'Heads up' },
    { key: 'body', label: 'Message', type: 'text', placeholder: '“{{title}}” needs attention' },
  ],
  'report.generate': [{ key: 'previousWeek', label: 'Report on the previous week', type: 'boolean' }],
  'task.boostUrgency': [{ key: 'amount', label: 'Urgency boost (0–30)', type: 'number' }],
  'schedule.suggest': [{ key: 'days', label: 'Days to plan', type: 'number' }],
  'review.recommend': [{ key: 'title', label: 'Title', type: 'text', placeholder: 'Review {{title}}' }],
  'milestone.updateMetric': [{ key: 'amount', label: 'Add to current value', type: 'number' }],
};

function ActionEditor({ action: a, index, milestones, fields, onChange, onRemove }: { action: AutomationAction; index: number; milestones: { id: string; title: string; criteria: { type: string } }[]; fields: string[]; onChange: (a: AutomationAction) => void; onRemove: () => void }) {
  const set = (k: string, v: string | number | boolean | null) => onChange({ ...a, params: { ...a.params, [k]: v } });
  const forced = a.type === 'milestone.updateMetric';
  return (
    <div className="rounded-lg border border-line bg-bg/40 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-faint">{index + 1}.</span>
        <Select className="h-8 w-auto text-[12px]" value={a.type} onChange={(e) => onChange({ ...a, type: e.target.value as ActionType, params: {} })} aria-label="Action">
          {(Object.keys(ACTION_LABELS) as ActionType[]).map((t) => <option key={t} value={t}>{ACTION_LABELS[t]}</option>)}
        </Select>
        <span className="flex-1" />
        <Switch checked={forced || a.params.requireApproval === true} disabled={forced} onCheckedChange={(v) => set('requireApproval', v)} label={<span className="text-[11px]">{forced ? 'Always asks first' : 'Ask first'}</span>} />
        <Button size="iconSm" variant="ghost" aria-label="Remove action" onClick={onRemove}><Trash2 /></Button>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {a.type === 'milestone.updateMetric' && (
          <Field label="Milestone">
            <Select className="h-8 text-[12px]" value={String(a.params.milestoneId ?? '')} onChange={(e) => set('milestoneId', e.target.value)}>
              <option value="">Choose…</option>
              {milestones.filter((m) => m.criteria.type === 'metric').map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </Select>
          </Field>
        )}
        {(ACTION_PARAMS[a.type] ?? []).map((p) => (
          <Field key={p.key} label={p.label}>
            {p.type === 'boolean' ? (
              <Switch checked={a.params[p.key] === true} onCheckedChange={(v) => set(p.key, v)} />
            ) : (
              <Input className="h-8 text-[12px]" type={p.type === 'number' ? 'number' : 'text'} placeholder={p.placeholder} value={a.params[p.key] == null ? '' : String(a.params[p.key])} onChange={(e) => set(p.key, p.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />
            )}
          </Field>
        ))}
        {a.type === 'study.recommend' && <p className="text-[11px] text-muted sm:col-span-2">Only runs for assignment and exam deadlines. Uses the Scheduling Engine to find a free slot and asks you to accept.</p>}
      </div>
      {(a.type === 'task.create' || a.type === 'notify' || a.type === 'review.recommend') && <p className="mt-1.5 text-[11px] text-faint">Placeholders: {fields.map((f) => `{{${f}}}`).join(' ')}</p>}
    </div>
  );
}
