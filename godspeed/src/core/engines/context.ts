/**
 * ENGINE I — Context Engine
 *
 * Aggregates the application's records into one immutable snapshot that every other engine
 * consumes. `loadContextData` reads the database; `assembleContext` is pure (and unit-tested).
 */
import { db } from '@/db/db';
import type {
  AcademicRecord,
  AthleticSession,
  CalendarEvent,
  FeedbackRecord,
  GameRecord,
  Goal,
  LearnedPreference,
  Milestone,
  Objective,
  Preferences,
  Project,
  ProjectItem,
  Recommendation,
  RecoveryCheckin,
  SkillDependency,
  SkillNode,
  SkillTree,
  Subject,
  Task,
} from '@/db/types';
import { getPrefs } from '@/db/repo/base';
import { expandEvents, expandProtected, type Occurrence } from '../calendar';
import { goalProgress, isClosed, isTaskBlocked, type GoalProgress } from './goal';
import { addDays, atTime, endOfDay, localDate, startOfDay } from '@/lib/time';

export interface ContextData {
  prefs: Preferences;
  tasks: Task[];
  events: CalendarEvent[];
  goals: Goal[];
  objectives: Objective[];
  milestones: Milestone[];
  skillTrees: SkillTree[];
  skillNodes: SkillNode[];
  skillDependencies: SkillDependency[];
  projects: Project[];
  projectItems: ProjectItem[];
  subjects: Subject[];
  academicRecords: AcademicRecord[];
  athleticSessions: AthleticSession[];
  gameRecords: GameRecord[];
  recoveryCheckins: RecoveryCheckin[];
  learned: LearnedPreference[];
  recommendations: Recommendation[];
  feedback: FeedbackRecord[];
}

export interface TimeWindow {
  start: Date;
  end: Date;
  minutes: number;
}

export interface ContextSnapshot extends ContextData {
  now: Date;
  today: string;
  energy: 1 | 2 | 3 | 4 | 5 | null;
  taskById: Map<string, Task>;
  openTasks: Task[];
  blockedTaskIds: Set<string>;
  /** Open tasks that have open subtasks (containers, not directly actionable). */
  parentTaskIds: Set<string>;
  learnedByKey: Map<string, LearnedPreference>;
  /** Fixed/protected occurrences for today. */
  todayOccurrences: Occurrence[];
  /** Free windows remaining today, after commitments and protected time. */
  freeWindowsToday: TimeWindow[];
  freeMinutesToday: number;
  /** Minutes free from now until the next commitment (0 inside a commitment). */
  minutesUntilNextCommitment: number;
  currentCommitment: Occurrence | null;
  nextCommitment: Occurrence | null;
  goalProgress: Map<string, GoalProgress>;
  workload: {
    completedMinutesToday: number;
    completedTasksToday: number;
    scheduledTaskMinutesToday: number;
    athleticLoad7d: number;
    athleticLoad28dWeeklyAvg: number;
  };
  recovery: RecoveryCheckin | null;
  constraints: string[];
}

export async function loadContextData(): Promise<ContextData> {
  const [
    prefs,
    tasks,
    events,
    goals,
    objectives,
    milestones,
    skillTrees,
    skillNodes,
    skillDependencies,
    projects,
    projectItems,
    subjects,
    academicRecords,
    athleticSessions,
    gameRecords,
    recoveryCheckins,
    learned,
    recommendations,
    feedback,
  ] = await Promise.all([
    getPrefs(),
    db.tasks.toArray(),
    db.events.toArray(),
    db.goals.toArray(),
    db.objectives.toArray(),
    db.milestones.toArray(),
    db.skillTrees.toArray(),
    db.skillNodes.toArray(),
    db.skillDependencies.toArray(),
    db.projects.toArray(),
    db.projectItems.toArray(),
    db.subjects.toArray(),
    db.academicRecords.toArray(),
    db.athleticSessions.toArray(),
    db.gameRecords.toArray(),
    db.recoveryCheckins.toArray(),
    db.learnedPreferences.toArray(),
    db.recommendations.orderBy('createdAt').reverse().limit(300).toArray(),
    db.feedback.orderBy('at').reverse().limit(500).toArray(),
  ]);
  return {
    prefs,
    tasks,
    events,
    goals,
    objectives,
    milestones,
    skillTrees,
    skillNodes,
    skillDependencies,
    projects,
    projectItems,
    subjects,
    academicRecords,
    athleticSessions,
    gameRecords,
    recoveryCheckins,
    learned,
    recommendations,
    feedback,
  };
}

export async function buildContext(now = new Date()): Promise<ContextSnapshot> {
  return assembleContext(await loadContextData(), now);
}

/** Subtracts busy intervals from [from, to) and returns free windows ≥ 1 minute. */
export function subtractIntervals(from: Date, to: Date, busy: { start: Date; end: Date }[]): TimeWindow[] {
  const sorted = busy.filter((b) => b.end > from && b.start < to).sort((a, b) => a.start.getTime() - b.start.getTime());
  const out: TimeWindow[] = [];
  let cursor = from;
  for (const b of sorted) {
    if (b.start > cursor) out.push(win(cursor, b.start < to ? b.start : to));
    if (b.end > cursor) cursor = b.end;
    if (cursor >= to) break;
  }
  if (cursor < to) out.push(win(cursor, to));
  return out.filter((w) => w.minutes >= 1);
}

function win(start: Date, end: Date): TimeWindow {
  return { start, end, minutes: Math.floor((end.getTime() - start.getTime()) / 60000) };
}

/** Commitments (fixed + protected + non-flexible events) on a given day. */
export function commitmentsOn(day: Date, data: Pick<ContextData, 'events' | 'prefs'>): Occurrence[] {
  const from = startOfDay(day);
  const to = addDays(from, 1);
  return [...expandEvents(data.events, from, to), ...expandProtected(data.prefs.protectedTime, from, to)].sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Free working windows for a day: inside dayStart–dayEnd, minus every commitment. */
export function freeWindowsOn(day: Date, data: Pick<ContextData, 'events' | 'prefs'>, now?: Date): TimeWindow[] {
  const ds = localDate(day);
  let from = atTime(ds, data.prefs.planning.dayStart);
  const to = atTime(ds, data.prefs.planning.dayEnd);
  if (now && now > from) from = new Date(Math.ceil(now.getTime() / (5 * 60000)) * 5 * 60000);
  if (from >= to) return [];
  const busy = commitmentsOn(day, data).filter((o) => !o.allDay && !(o.kind === 'block' && o.flexible));
  return subtractIntervals(from, to, busy);
}

export function assembleContext(data: ContextData, now: Date): ContextSnapshot {
  const today = localDate(now);
  const taskById = new Map(data.tasks.map((t) => [t.id, t]));
  const openTasks = data.tasks.filter((t) => !isClosed(t));
  const blockedTaskIds = new Set(openTasks.filter((t) => isTaskBlocked(t, taskById)).map((t) => t.id));
  const parentTaskIds = new Set(openTasks.filter((t) => t.parentId && taskById.has(t.parentId)).map((t) => t.parentId!));
  const learnedByKey = new Map(data.learned.map((l) => [l.key, l]));
  const energy = data.prefs.energy?.date === today ? data.prefs.energy.level : null;

  const todayOccurrences = commitmentsOn(now, data);
  const freeWindowsToday = freeWindowsOn(now, data, now);
  const freeMinutesToday = freeWindowsToday.reduce((a, w) => a + w.minutes, 0);
  const currentCommitment = todayOccurrences.find((o) => !o.allDay && o.start <= now && o.end > now && !(o.kind === 'block' && o.flexible)) ?? null;
  const nextCommitment = todayOccurrences.find((o) => !o.allDay && o.start > now) ?? null;
  const firstWindow = freeWindowsToday[0];
  const minutesUntilNextCommitment = currentCommitment || !firstWindow || firstWindow.start.getTime() - now.getTime() > 5 * 60000 ? 0 : firstWindow.minutes;

  const progressInputs = { tasks: data.tasks, skillNodes: data.skillNodes, academicRecords: data.academicRecords };
  const goalProg = new Map(data.goals.map((g) => [g.id, goalProgress(g, data.objectives, data.milestones, progressInputs)]));

  const dayStart = startOfDay(now);
  const dayEnd = endOfDay(now);
  const doneToday = data.tasks.filter((t) => t.status === 'done' && t.completedAt && new Date(t.completedAt) >= dayStart);
  const scheduledToday = openTasks.filter((t) => t.scheduledStart && new Date(t.scheduledStart) >= dayStart && new Date(t.scheduledStart) <= dayEnd);
  const load = (s: AthleticSession) => s.durationMinutes * s.intensity;
  const d7 = localDate(addDays(now, -6));
  const d28 = localDate(addDays(now, -27));
  const athleticLoad7d = data.athleticSessions.filter((s) => s.date >= d7 && s.date <= today).reduce((a, s) => a + load(s), 0);
  const athleticLoad28 = data.athleticSessions.filter((s) => s.date >= d28 && s.date <= today).reduce((a, s) => a + load(s), 0);
  const recovery = data.recoveryCheckins.find((r) => r.date === today) ?? null;

  const constraints: string[] = [];
  if (currentCommitment) constraints.push(`Now: ${currentCommitment.title} until ${currentCommitment.end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`);
  if (nextCommitment) constraints.push(`Next commitment: ${nextCommitment.title} at ${nextCommitment.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`);
  if (energy != null && energy <= 2) constraints.push(`You reported low energy (${energy}/5) today.`);
  if (recovery?.pain) constraints.push('You reported pain today; high-intensity training is excluded.');
  const focusMinutes = doneToday.reduce((a, t) => a + (t.actualMinutes ?? 0), 0);
  if (focusMinutes >= data.prefs.planning.maxFocusMinutesPerDay) constraints.push(`You've logged ${focusMinutes} focused minutes today, reaching your daily limit of ${data.prefs.planning.maxFocusMinutesPerDay}.`);

  return {
    ...data,
    now,
    today,
    energy,
    taskById,
    openTasks,
    blockedTaskIds,
    parentTaskIds,
    learnedByKey,
    todayOccurrences,
    freeWindowsToday,
    freeMinutesToday,
    minutesUntilNextCommitment,
    currentCommitment,
    nextCommitment,
    goalProgress: goalProg,
    workload: {
      completedMinutesToday: focusMinutes,
      completedTasksToday: doneToday.length,
      scheduledTaskMinutesToday: scheduledToday.reduce((a, t) => a + Math.max(0, (new Date(t.scheduledEnd ?? t.scheduledStart!).getTime() - new Date(t.scheduledStart!).getTime()) / 60000), 0),
      athleticLoad7d,
      athleticLoad28dWeeklyAvg: athleticLoad28 / 4,
    },
    recovery,
    constraints,
  };
}
