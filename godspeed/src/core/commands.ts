/**
 * GODSPEED Core command system. Structured commands (no chat, no generated text): each command
 * calls engine functions and returns a structured result built from the computation.
 */
import { db } from '@/db/db';
import type { EntityRef, Recommendation } from '@/db/types';
import { buildContext } from './engines/context';
import { findBlockedObjectives, findBottlenecks } from './engines/goal';
import { generateInsights } from './engines/insight';
import { describePreference } from './engines/learning';
import { proposeSchedule } from './engines/scheduling';
import { computePriorities } from './engines/priority';
import { findNextAction, generatePlan, generateWeeklyReview, recalculatePriorities, recommendStudySession, recordDecision, serialiseProposal, type StoredProposal } from './service';
import type { DecisionResult } from './engines/decision';
import { DAY, formatDateTime, relative } from '@/lib/time';

export interface ResultItem {
  text: string;
  detail?: string;
  ref?: EntityRef | null;
  tone?: 'info' | 'warning' | 'positive';
}

export interface CommandResult {
  title: string;
  summary: string;
  sections: { heading: string; items: ResultItem[]; empty?: string }[];
  recommendations?: Recommendation[];
  proposal?: StoredProposal;
  proposalRecommendationId?: string;
  decision?: DecisionResult;
}

export interface CoreCommand {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  run: () => Promise<CommandResult>;
}

export const COMMANDS: CoreCommand[] = [
  {
    id: 'plan-today',
    label: "Generate today's plan",
    description: 'Scheduling Engine: places eligible tasks into today’s free windows around commitments and protected time.',
    keywords: ['plan', 'today', 'schedule', 'day'],
    run: async () => {
      const { proposal, recommendation } = await generatePlan(1);
      return planResult("Today's plan", serialiseProposal(proposal), recommendation?.id);
    },
  },
  {
    id: 'plan-week',
    label: 'Plan my week',
    description: 'Scheduling Engine over the next 7 days, with dependencies, splitting and deadline backtracking.',
    keywords: ['plan', 'week', 'schedule'],
    run: async () => {
      const { proposal, recommendation } = await generatePlan(7);
      return planResult('Plan for the week', serialiseProposal(proposal), recommendation?.id);
    },
  },
  {
    id: 'next-action',
    label: 'Find my next action',
    description: 'Decision Engine: ranks what to do now under your current time, energy and constraints.',
    keywords: ['next', 'action', 'what', 'now', 'do'],
    run: async () => {
      const { result, recommendations } = await findNextAction();
      return {
        title: 'Next action',
        summary: result.summary,
        decision: result,
        recommendations,
        sections: [
          { heading: 'Constraints applied', items: result.constraints.map((c) => ({ text: c })), empty: 'No special constraints right now.' },
          { heading: 'Excluded before ranking', items: result.rejected.slice(0, 12).map((r) => ({ text: r.title, detail: r.reason })), empty: 'Nothing was excluded.' },
        ],
      };
    },
  },
  {
    id: 'review-progress',
    label: 'Review my progress',
    description: 'Goal Engine progress, this week’s statistics and Insight Engine findings.',
    keywords: ['progress', 'review', 'goals', 'stats'],
    run: async () => {
      const ctx = await buildContext();
      const snaps = await db.progressSnapshots.toArray();
      const review = await generateWeeklyReview(ctx.now);
      const insights = generateInsights(ctx, snaps);
      const goals = ctx.goals.filter((g) => g.status === 'active').map((g) => {
        const p = ctx.goalProgress.get(g.id);
        return { text: g.title, detail: p?.value == null ? 'No milestone data yet' : `${Math.round(p.value)}% complete${g.targetDate ? ` · target ${g.targetDate}` : ''}`, ref: { type: 'goal' as const, id: g.id } };
      });
      await recordDecision('Review my progress', 'Goal + Insight', `${goals.length} goals, ${insights.length} insights`, {}, { stats: review.stats }, review.highlights);
      return {
        title: 'Progress review',
        summary: `This week: ${review.stats.tasksCompleted} tasks completed, ${review.stats.focusMinutes} logged minutes, ${review.stats.milestonesCompleted} milestones reached.`,
        sections: [
          { heading: 'Goals', items: goals, empty: 'No active goals yet. Add one in Objectives.' },
          { heading: 'Highlights', items: review.highlights.map((h) => ({ text: h, tone: 'positive' as const })), empty: 'Nothing recorded this week yet.' },
          { heading: 'Needs attention', items: review.concerns.map((c) => ({ text: c, tone: 'warning' as const })), empty: 'Nothing flagged.' },
          { heading: 'Insights', items: insights.map((i) => ({ text: i.title, detail: `${i.kind === 'pattern' ? 'Tentative pattern · ' : ''}${i.text}`, tone: i.tone })), empty: 'Not enough history for insights yet.' },
        ],
      };
    },
  },
  {
    id: 'deadlines',
    label: 'Identify upcoming deadlines',
    description: 'Every task and academic deadline in your planning horizon, with current priority.',
    keywords: ['deadline', 'due', 'upcoming', 'exam', 'assignment'],
    run: async () => {
      const ctx = await buildContext();
      const horizon = ctx.now.getTime() + ctx.prefs.planning.deadlineHorizonDays * DAY;
      const prio = new Map(computePriorities(ctx).ranked.map((r) => [r.task.id, r.score]));
      const items: (ResultItem & { at: number })[] = [];
      for (const t of ctx.openTasks) {
        if (!t.deadline) continue;
        const at = new Date(t.deadline).getTime();
        if (at > horizon) continue;
        items.push({ at, text: t.title, detail: `${at < ctx.now.getTime() ? 'Overdue · ' : ''}${formatDateTime(t.deadline)} (${relative(t.deadline, ctx.now)})${prio.has(t.id) ? ` · priority ${prio.get(t.id)}` : ctx.blockedTaskIds.has(t.id) ? ' · blocked' : ''}`, ref: { type: 'task', id: t.id }, tone: at < ctx.now.getTime() ? 'warning' : 'info' });
      }
      for (const r of ctx.academicRecords) {
        if (!r.dueAt || r.status === 'graded' || r.status === 'submitted') continue;
        const at = new Date(r.dueAt).getTime();
        if (at > horizon) continue;
        const s = ctx.subjects.find((x) => x.id === r.subjectId);
        items.push({ at, text: `${s?.name ?? ''} ${r.type}: ${r.title}`, detail: `${formatDateTime(r.dueAt)} (${relative(r.dueAt, ctx.now)})`, ref: { type: 'academicRecord', id: r.id }, tone: at < ctx.now.getTime() ? 'warning' : 'info' });
      }
      items.sort((a, b) => a.at - b.at);
      return { title: 'Upcoming deadlines', summary: `${items.length} deadline${items.length === 1 ? '' : 's'} in the next ${ctx.prefs.planning.deadlineHorizonDays} days.`, sections: [{ heading: 'By date', items, empty: 'No deadlines in your horizon.' }] };
    },
  },
  {
    id: 'conflicts',
    label: 'Find scheduling conflicts',
    description: 'Overlapping commitments, tasks scheduled over commitments or after deadlines, and work that cannot fit this week.',
    keywords: ['conflict', 'overlap', 'clash'],
    run: async () => {
      const ctx = await buildContext();
      const p = proposeSchedule(ctx, { days: 7 });
      await recordDecision('Find scheduling conflicts', 'Scheduling', `${p.conflicts.length} calendar conflicts, ${p.existingConflicts.length} schedule conflicts`, {}, {}, p.conflicts.map((c) => c.description));
      return {
        title: 'Scheduling conflicts',
        summary: `${p.conflicts.filter((c) => c.severity === 'hard').length} hard and ${p.conflicts.filter((c) => c.severity === 'soft').length} soft calendar overlaps; ${p.existingConflicts.length} problem(s) in the current schedule; ${p.unscheduled.length} task(s) that can't fit this week.`,
        proposal: serialiseProposal(p),
        sections: [
          { heading: 'Calendar overlaps', items: p.conflicts.map((c) => ({ text: c.description, detail: c.severity === 'hard' ? 'Two fixed commitments overlap.' : 'Overlaps protected or flexible time.', tone: c.severity === 'hard' ? 'warning' : 'info' })), empty: 'No overlaps in the next 7 days.' },
          { heading: 'Current schedule', items: p.existingConflicts.map((c) => ({ text: c, tone: 'warning' })), empty: 'Your scheduled tasks don’t clash with anything.' },
          { heading: 'Cannot fit this week', items: p.unscheduled.map((u) => ({ text: u.title, detail: u.reason, ref: { type: 'task', id: u.taskId } })), empty: 'Everything fits.' },
          { heading: 'Rescheduling proposal', items: p.moves.slice(0, 15).map((m) => ({ text: m.title, detail: `${m.from ? formatDateTime(m.from.start) : 'Unscheduled'} → ${m.to ? formatDateTime(m.to.start) : 'Unscheduled'}`, ref: { type: 'task', id: m.taskId } })), empty: 'No changes needed.' },
        ],
      };
    },
  },
  {
    id: 'blocked',
    label: 'Find blocked objectives',
    description: 'Goal Engine: objectives that cannot progress, blocked tasks and bottlenecks.',
    keywords: ['blocked', 'stuck', 'bottleneck', 'objective'],
    run: async () => {
      const ctx = await buildContext();
      const blocked = findBlockedObjectives(ctx.goals, ctx.objectives, ctx.milestones, { tasks: ctx.tasks, skillNodes: ctx.skillNodes, academicRecords: ctx.academicRecords });
      const bottlenecks = findBottlenecks(ctx.tasks);
      const blockedTasks = ctx.openTasks.filter((t) => ctx.blockedTaskIds.has(t.id));
      return {
        title: 'Blocked objectives',
        summary: `${blocked.length} blocked objective(s), ${blockedTasks.length} blocked task(s), ${bottlenecks.length} bottleneck(s).`,
        sections: [
          { heading: 'Objectives', items: blocked.map((b) => ({ text: `${b.objective.title}${b.goal ? ` (${b.goal.title})` : ''}`, detail: b.reasons.join(' '), ref: { type: 'objective', id: b.objective.id }, tone: 'warning' })), empty: 'No blocked objectives.' },
          { heading: 'Bottlenecks', items: bottlenecks.map((b) => ({ text: b.task.title, detail: `${b.blockedCount} task(s) waiting: ${b.blockedTitles.join(', ')}`, ref: { type: 'task', id: b.task.id } })), empty: 'No task is holding up others.' },
          { heading: 'Blocked tasks', items: blockedTasks.map((t) => ({ text: t.title, detail: `Waiting on ${t.dependsOn.map((d) => ctx.taskById.get(d)).filter((x) => x && x.status !== 'done').map((x) => `“${x!.title}”`).join(', ')}`, ref: { type: 'task', id: t.id } })), empty: 'No blocked tasks.' },
        ],
      };
    },
  },
  {
    id: 'inactive',
    label: 'Review inactive projects',
    description: 'Active projects with no recorded activity for 7+ days.',
    keywords: ['inactive', 'project', 'stale'],
    run: async () => {
      const ctx = await buildContext();
      const items = ctx.projects
        .filter((p) => p.status === 'active')
        .map((p) => ({ p, idle: (ctx.now.getTime() - new Date(p.lastActivityAt).getTime()) / DAY }))
        .filter((x) => x.idle >= 7)
        .sort((a, b) => b.idle - a.idle)
        .map(({ p, idle }) => {
          const open = ctx.openTasks.filter((t) => t.links.projectId === p.id).length;
          return { text: p.title, detail: `No activity for ${Math.floor(idle)} days · ${open} open task(s)${p.deadline ? ` · deadline ${p.deadline}` : ''}`, ref: { type: 'project' as const, id: p.id }, tone: idle >= 14 ? ('warning' as const) : ('info' as const) };
        });
      return { title: 'Inactive projects', summary: `${items.length} active project(s) without activity for a week or more.`, sections: [{ heading: 'Projects', items, empty: 'All active projects have recent activity.' }] };
    },
  },
  {
    id: 'learned',
    label: 'Review learned preferences',
    description: 'Adaptive Learning Engine: every learned value, its evidence and whether it is in use.',
    keywords: ['learned', 'preferences', 'learning', 'estimates'],
    run: async () => {
      const prefs = (await db.preferences.get('prefs'))!;
      const learned = await db.learnedPreferences.toArray();
      const byKind = (k: string) => learned.filter((l) => l.kind === k).map((l) => ({ text: `${l.label}${l.source === 'explicit' ? ' (set by you)' : ''}`, detail: describePreference(l, prefs.learning.minObservations) }));
      return {
        title: 'Learned preferences',
        summary: `${learned.length} learned value(s). Learning is ${prefs.learning.enabled ? 'on' : 'off'}; values are used after ${prefs.learning.minObservations} observations. Manage them in Settings.`,
        sections: [
          { heading: 'Duration estimates', items: byKind('duration'), empty: 'Complete tasks with an estimate and actual time to start learning.' },
          { heading: 'Working hours', items: byKind('hours'), empty: 'No completions recorded yet.' },
          { heading: 'Postponement', items: byKind('postpone'), empty: 'No data yet.' },
          { heading: 'Recommendation acceptance', items: byKind('acceptance'), empty: 'Respond to recommendations to build this.' },
        ],
      };
    },
  },
  {
    id: 'study',
    label: 'Plan study sessions',
    description: 'Recommends study sessions for upcoming exams and assignments that need more preparation.',
    keywords: ['study', 'exam', 'academic', 'session'],
    run: async () => {
      const now = Date.now();
      const recs = (await db.academicRecords.toArray()).filter((r) => r.dueAt && new Date(r.dueAt).getTime() > now && new Date(r.dueAt).getTime() < now + 21 * DAY && r.status !== 'graded' && r.status !== 'submitted');
      const out: Recommendation[] = [];
      for (const r of recs) {
        const rec = await recommendStudySession(r.id);
        if (rec) out.push(rec);
      }
      return {
        title: 'Study sessions',
        summary: out.length ? `${out.length} study session(s) recommended for ${recs.length} upcoming item(s).` : recs.length ? 'Upcoming items already have enough study time done or planned.' : 'No exams or assignments due in the next 3 weeks.',
        recommendations: out,
        sections: [],
      };
    },
  },
  {
    id: 'recalc',
    label: 'Recalculate priorities',
    description: 'Priority Engine: re-ranks every open task and logs the factor breakdown.',
    keywords: ['priority', 'priorities', 'rank', 'recalculate'],
    run: async () => {
      const ctx = await buildContext();
      const run = computePriorities(ctx);
      await recalculatePriorities();
      return {
        title: 'Priorities',
        summary: `Ranked ${run.ranked.length} eligible tasks; ${run.excluded.length} excluded.`,
        sections: [
          { heading: 'Ranking', items: run.ranked.slice(0, 15).map((r) => ({ text: `${r.score} · ${r.task.title}`, detail: r.contributions.filter((c) => c.contribution > 0).sort((a, b) => b.contribution - a.contribution).map((c) => `${c.note} (+${c.contribution})`).join(' · '), ref: { type: 'task' as const, id: r.task.id } })), empty: 'No eligible tasks.' },
          { heading: 'Excluded', items: run.excluded.map((e) => ({ text: e.task.title, detail: e.reason })), empty: 'None.' },
        ],
      };
    },
  },
];

function planResult(title: string, p: StoredProposal, recId?: string): CommandResult {
  return {
    title,
    summary: `${new Set(p.blocks.map((b) => b.taskId)).size} task(s) placed in ${p.blocks.length} block(s); ${p.unscheduled.length} could not be placed. Review and apply below.`,
    proposal: p,
    proposalRecommendationId: recId,
    sections: [
      { heading: 'How this plan was made', items: p.explanation.map((e) => ({ text: e })) },
      { heading: 'Could not be placed', items: p.unscheduled.map((u) => ({ text: u.title, detail: u.reason, ref: { type: 'task', id: u.taskId }, tone: 'warning' })), empty: 'Everything eligible was placed.' },
      { heading: 'Conflicts', items: [...p.conflicts.map((c) => ({ text: c.description, tone: 'warning' as const })), ...p.existingConflicts.map((c) => ({ text: c, tone: 'warning' as const }))], empty: 'No conflicts.' },
    ],
  };
}

export function findCommand(query: string): CoreCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return COMMANDS;
  const words = q.split(/\s+/);
  return COMMANDS.map((c) => ({ c, score: words.reduce((a, w) => a + (c.label.toLowerCase().includes(w) ? 2 : 0) + (c.keywords.some((k) => k.startsWith(w)) ? 1 : 0), 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.c);
}
