/**
 * ENGINE VI — Automation Engine
 *
 * Event-driven trigger → condition → action rules.
 * - Event triggers react to domain events emitted by the repository.
 * - Time triggers (deadline approaching, project inactivity, scheduled review) are evaluated
 *   while the app is open and once on start-up, which also catches up on triggers missed
 *   while it was closed. There is no background execution when the app is closed.
 * - Safety: per-subject de-duplication, cooldowns, a chain-depth limit, a global rate limit
 *   (circuit breaker) and approval for record-changing actions.
 */
import type { AutomationAction, AutomationRule, Condition, ConditionOperator, EntityRef, TriggerType } from '@/db/types';

export const MAX_CHAIN_DEPTH = 3;
export const MAX_EXECUTIONS_PER_MINUTE = 30;

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  'task.created': 'A task is created',
  'task.completed': 'A task is completed',
  'deadline.approaching': 'A deadline is approaching',
  'calendar.updated': 'The calendar changes',
  'milestone.completed': 'A milestone is completed',
  'skill.unlocked': 'A skill is unlocked',
  'project.inactive': 'A project becomes inactive',
  'review.scheduled': 'A scheduled review time arrives',
};

export const ACTION_LABELS: Record<AutomationAction['type'], string> = {
  'task.create': 'Create a task',
  notify: 'Show a notification',
  'report.generate': 'Generate a weekly report',
  'priority.recalculate': 'Recalculate priorities',
  'task.boostUrgency': 'Increase urgency',
  'schedule.suggest': 'Suggest a schedule',
  'review.recommend': 'Recommend a review',
  'study.recommend': 'Recommend a study session',
  'milestone.updateMetric': 'Update a milestone metric',
};

/** Actions that change progression records need explicit approval before running. */
export function needsApproval(a: AutomationAction): boolean {
  return a.type === 'milestone.updateMetric' || a.params.requireApproval === true;
}

/** Fields available to conditions, per trigger. Used by the visual builder. */
export const TRIGGER_FIELDS: Record<TriggerType, { field: string; label: string; type: 'string' | 'number' | 'boolean' }[]> = {
  'task.created': taskFields(),
  'task.completed': [...taskFields(), { field: 'actualMinutes', label: 'Actual minutes', type: 'number' }],
  'deadline.approaching': [
    { field: 'subjectType', label: 'Item type (task / assignment / exam / quiz / project / lab)', type: 'string' },
    { field: 'title', label: 'Title', type: 'string' },
    { field: 'category', label: 'Category or subject', type: 'string' },
    { field: 'hoursLeft', label: 'Hours left', type: 'number' },
    { field: 'isComplete', label: 'Is complete', type: 'boolean' },
    { field: 'importance', label: 'Importance (tasks)', type: 'number' },
    { field: 'plannedStudyMinutes', label: 'Study minutes planned or done', type: 'number' },
  ],
  'calendar.updated': [
    { field: 'change', label: 'Change (created / updated / deleted / deadline)', type: 'string' },
    { field: 'kind', label: 'Event kind', type: 'string' },
  ],
  'milestone.completed': [
    { field: 'title', label: 'Milestone title', type: 'string' },
    { field: 'goal', label: 'Goal title', type: 'string' },
  ],
  'skill.unlocked': [
    { field: 'title', label: 'Skill title', type: 'string' },
    { field: 'tree', label: 'Skill tree', type: 'string' },
  ],
  'project.inactive': [
    { field: 'title', label: 'Project title', type: 'string' },
    { field: 'daysInactive', label: 'Days inactive', type: 'number' },
    { field: 'openTasks', label: 'Open tasks', type: 'number' },
  ],
  'review.scheduled': [{ field: 'weekday', label: 'Weekday (0 = Sunday)', type: 'number' }],
};

function taskFields() {
  return [
    { field: 'title', label: 'Title', type: 'string' as const },
    { field: 'category', label: 'Category', type: 'string' as const },
    { field: 'kind', label: 'Kind', type: 'string' as const },
    { field: 'importance', label: 'Importance', type: 'number' as const },
    { field: 'hasDeadline', label: 'Has deadline', type: 'boolean' as const },
    { field: 'linkedToGoal', label: 'Linked to a goal', type: 'boolean' as const },
    { field: 'linkedToProject', label: 'Linked to a project', type: 'boolean' as const },
  ];
}

export type Facts = Record<string, string | number | boolean | null | undefined>;

function compare(actual: Facts[string], op: ConditionOperator, expected: string | number | boolean | null): boolean {
  if (op === 'exists') return actual !== null && actual !== undefined && actual !== '';
  if (actual === undefined || actual === null) return false;
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  switch (op) {
    case 'eq':
      return typeof actual === 'boolean' ? actual === (expected === true || expected === 'true') : String(actual).toLowerCase() === String(expected).toLowerCase();
    case 'neq':
      return typeof actual === 'boolean' ? actual !== (expected === true || expected === 'true') : String(actual).toLowerCase() !== String(expected).toLowerCase();
    case 'gt':
      return num(actual) > num(expected);
    case 'gte':
      return num(actual) >= num(expected);
    case 'lt':
      return num(actual) < num(expected);
    case 'lte':
      return num(actual) <= num(expected);
    case 'contains':
      return String(actual).toLowerCase().includes(String(expected ?? '').toLowerCase());
  }
}

/** Evaluates AND / OR / NOT condition trees against facts. Null condition = always true. */
export function evaluateCondition(c: Condition | null, facts: Facts): boolean {
  if (!c) return true;
  switch (c.kind) {
    case 'and':
      return c.children.every((x) => evaluateCondition(x, facts));
    case 'or':
      return c.children.length === 0 ? true : c.children.some((x) => evaluateCondition(x, facts));
    case 'not':
      return !evaluateCondition(c.child, facts);
    case 'compare':
      return compare(facts[c.field], c.op, c.value);
  }
}

export function describeCondition(c: Condition | null): string {
  if (!c) return 'always';
  switch (c.kind) {
    case 'and':
      return c.children.length ? c.children.map(describeCondition).join(' AND ') : 'always';
    case 'or':
      return c.children.length ? `(${c.children.map(describeCondition).join(' OR ')})` : 'always';
    case 'not':
      return `NOT (${describeCondition(c.child)})`;
    case 'compare': {
      const ops: Record<ConditionOperator, string> = { eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', contains: 'contains', exists: 'is set' };
      return `${c.field} ${ops[c.op]}${c.op === 'exists' ? '' : ` ${JSON.stringify(c.value)}`}`;
    }
  }
}

/** Replaces {{field}} placeholders with fact values. */
export function fillTemplate(text: string, facts: Facts): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (facts[k] === undefined || facts[k] === null ? '' : String(facts[k])));
}

export interface GateInput {
  rule: AutomationRule;
  dedupeKey: string;
  depth: number;
  now: Date;
  existingKeys: Set<string>;
  recentExecutionCount: number;
}

export type GateResult = { ok: true } | { ok: false; reason: string; log: boolean };

/** Safety checks before a rule may run. */
export function gate(g: GateInput): GateResult {
  if (!g.rule.enabled) return { ok: false, reason: 'Rule disabled', log: false };
  if (g.depth >= MAX_CHAIN_DEPTH) return { ok: false, reason: `Loop protection: chain depth ${g.depth} reached the limit of ${MAX_CHAIN_DEPTH}`, log: true };
  if (g.existingKeys.has(g.dedupeKey)) return { ok: false, reason: 'Already handled (duplicate prevented)', log: false };
  if (g.recentExecutionCount >= MAX_EXECUTIONS_PER_MINUTE) return { ok: false, reason: `Circuit breaker: more than ${MAX_EXECUTIONS_PER_MINUTE} automation runs in one minute`, log: true };
  if (g.rule.lastRunAt && g.rule.cooldownMinutes > 0) {
    const next = new Date(g.rule.lastRunAt).getTime() + g.rule.cooldownMinutes * 60000;
    if (g.now.getTime() < next) return { ok: false, reason: `Cooldown until ${new Date(next).toLocaleTimeString()}`, log: true };
  }
  return { ok: true };
}

/** Most recent occurrence of a weekly review slot at or before `now`. */
export function lastReviewSlot(now: Date, weekday: number, time: string): Date {
  const [h, m] = time.split(':').map(Number);
  const d = new Date(now);
  d.setHours(h ?? 0, m ?? 0, 0, 0);
  const diff = (d.getDay() - weekday + 7) % 7;
  d.setDate(d.getDate() - diff);
  if (d > now) d.setDate(d.getDate() - 7);
  return d;
}

export interface Subject {
  ref: EntityRef | null;
  facts: Facts;
  dedupeKey: string;
  catchUp?: boolean;
  label: string;
}

/** Ready-made rules the user can add with one click (they start enabled only when added). */
export function ruleTemplates(): Omit<AutomationRule, 'id' | 'createdAt' | 'updatedAt' | 'lastRunAt' | 'lastCheckedAt'>[] {
  const a = (type: AutomationAction['type'], params: AutomationAction['params'] = {}): AutomationAction => ({ id: Math.random().toString(36).slice(2), type, params });
  return [
    {
      name: 'Assignment deadline approaching',
      description: 'When an assignment or exam is due within 72 hours and is not complete, raise its urgency and recommend a study session.',
      enabled: true,
      trigger: { type: 'deadline.approaching', params: { withinHours: 72, scope: 'academic' } },
      condition: { kind: 'and', children: [{ kind: 'compare', field: 'isComplete', op: 'eq', value: false }] },
      actions: [a('task.boostUrgency', { amount: 20 }), a('study.recommend', {})],
      cooldownMinutes: 0,
    },
    {
      name: 'Weekly review',
      description: 'Every Sunday at 18:00, generate a weekly report and recommend a review.',
      enabled: true,
      trigger: { type: 'review.scheduled', params: { weekday: 0, time: '18:00' } },
      condition: null,
      actions: [a('report.generate', {}), a('review.recommend', { title: 'Weekly review' })],
      cooldownMinutes: 60,
    },
    {
      name: 'Inactive project check-in',
      description: 'When an active project has had no activity for 14 days, recommend reviewing it.',
      enabled: true,
      trigger: { type: 'project.inactive', params: { days: 14 } },
      condition: null,
      actions: [a('review.recommend', { title: 'Review project “{{title}}”' }), a('notify', { title: 'Project inactive', body: '“{{title}}” has had no activity for {{daysInactive}} days.' })],
      cooldownMinutes: 0,
    },
    {
      name: 'Re-plan after calendar changes',
      description: 'When a fixed commitment is added or changed, suggest an updated schedule for today.',
      enabled: true,
      trigger: { type: 'calendar.updated', params: {} },
      condition: { kind: 'not', child: { kind: 'compare', field: 'kind', op: 'eq', value: 'scheduled' } },
      actions: [a('schedule.suggest', { days: 1 })],
      cooldownMinutes: 30,
    },
    {
      name: 'Celebrate milestones',
      description: 'When a milestone is completed, show a notification and recalculate priorities.',
      enabled: true,
      trigger: { type: 'milestone.completed', params: {} },
      condition: null,
      actions: [a('notify', { title: 'Milestone reached', body: '“{{title}}” is complete ({{goal}}).' }), a('priority.recalculate', {})],
      cooldownMinutes: 0,
    },
    {
      name: 'Follow up on high-importance work',
      description: 'When a task with importance 5 is completed, create a short review task.',
      enabled: true,
      trigger: { type: 'task.completed', params: {} },
      condition: { kind: 'and', children: [{ kind: 'compare', field: 'importance', op: 'gte', value: 5 }, { kind: 'not', child: { kind: 'compare', field: 'kind', op: 'eq', value: 'review' } }] },
      actions: [a('task.create', { title: 'Review outcome of “{{title}}”', estimateMinutes: 10, importance: 2, kind: 'review' })],
      cooldownMinutes: 0,
    },
  ];
}
