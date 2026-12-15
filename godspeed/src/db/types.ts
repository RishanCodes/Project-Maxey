/**
 * GODSPEED OS — shared data model.
 *
 * Every module reads and writes these entities. There is exactly one authoritative
 * record per entity: modules link to each other by id instead of copying records.
 *
 * Conventions
 * - `id`: stable UUID string generated on creation, never reused.
 * - Instants (`createdAt`, `start`, `deadline` …) are ISO-8601 strings in UTC.
 * - Calendar days (`date`) are local `YYYY-MM-DD` strings.
 * - Durations are whole minutes.
 */

export type ID = string;
export type ISODateTime = string;
export type LocalDate = string; // YYYY-MM-DD

export interface BaseEntity {
  id: ID;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

/* ------------------------------------------------------------------ */
/* Cross-module references                                              */
/* ------------------------------------------------------------------ */

export type EntityType =
  | 'task'
  | 'event'
  | 'routine'
  | 'goal'
  | 'objective'
  | 'milestone'
  | 'skillTree'
  | 'skillNode'
  | 'project'
  | 'projectItem'
  | 'subject'
  | 'academicRecord'
  | 'athleticSession'
  | 'gameRecord'
  | 'recoveryCheckin'
  | 'note'
  | 'journalEntry'
  | 'automationRule';

export interface EntityRef {
  type: EntityType;
  id: ID;
}

/* ------------------------------------------------------------------ */
/* Preferences                                                          */
/* ------------------------------------------------------------------ */

export interface PriorityWeights {
  deadline: number;
  importance: number;
  goal: number;
  dependency: number;
  context: number;
  age: number;
}

export type WidgetType =
  | 'briefing'
  | 'nextAction'
  | 'schedule'
  | 'deadlines'
  | 'priorities'
  | 'objectives'
  | 'projects'
  | 'insights'
  | 'activity'
  | 'capture'
  | 'academics'
  | 'athletics';

export interface DashboardWidget {
  type: WidgetType;
  visible: boolean;
}

export interface ProtectedTimeRule {
  id: ID;
  label: string;
  kind: ProtectedKind;
  /** 0 = Sunday … 6 = Saturday */
  weekdays: number[];
  start: string; // HH:mm local
  end: string; // HH:mm local (may be earlier than start => crosses midnight)
  enabled: boolean;
}

export type ProtectedKind = 'sleep' | 'meal' | 'recovery' | 'leisure' | 'personal' | 'family';

export interface StatDefinition {
  key: string;
  label: string;
  /** Higher is better unless false (e.g. turnovers). */
  higherIsBetter: boolean;
}

export interface Preferences {
  id: 'prefs';
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  schemaVersion: number;
  name: string;
  categories: string[];
  onboardingComplete: boolean;
  theme: {
    accent: string;
    density: 'comfortable' | 'compact';
    reducedMotion: boolean;
    fontScale: number; // 0.9 – 1.25
    highContrast: boolean;
  };
  dashboard: DashboardWidget[];
  priorityWeights: PriorityWeights;
  planning: {
    dayStart: string; // HH:mm
    dayEnd: string; // HH:mm
    defaultTaskMinutes: number;
    allowSplitting: boolean;
    minBlockMinutes: number;
    bufferMinutes: number;
    maxFocusMinutesPerDay: number;
    preferMornings: boolean;
    workingDays: number[];
    deadlineHorizonDays: number;
  };
  protectedTime: ProtectedTimeRule[];
  learning: {
    enabled: boolean;
    alpha: number;
    minObservations: number;
    /** Learned estimate is clamped to [estimate / maxRatio, estimate * maxRatio]. */
    maxAdjustRatio: number;
  };
  athletics: {
    sport: string;
    stats: StatDefinition[];
    weeklyLoadCeiling: number; // sum of duration × intensity
  };
  journalPrompts: string[];
  /** Energy the user reported today, 1 (drained) – 5 (fresh). */
  energy?: { date: LocalDate; level: 1 | 2 | 3 | 4 | 5 };
}

/* ------------------------------------------------------------------ */
/* Planner                                                              */
/* ------------------------------------------------------------------ */

export type TaskStatus = 'inbox' | 'todo' | 'in_progress' | 'done' | 'cancelled';
export type EnergyLevel = 'low' | 'medium' | 'high';
export type TaskKind = 'task' | 'study' | 'training' | 'feature' | 'bug' | 'review' | 'routine';

export interface TaskLinks {
  goalId?: ID;
  objectiveId?: ID;
  milestoneId?: ID;
  projectId?: ID;
  projectItemId?: ID;
  subjectId?: ID;
  academicRecordId?: ID;
  skillNodeId?: ID;
  noteId?: ID;
}

export interface TimeLog {
  start: ISODateTime;
  end: ISODateTime;
  minutes: number;
}

export interface Task extends BaseEntity {
  title: string;
  notes: string;
  status: TaskStatus;
  kind: TaskKind;
  importance: 1 | 2 | 3 | 4 | 5;
  energy: EnergyLevel;
  category: string;
  tags: string[];
  estimateMinutes: number | null;
  actualMinutes: number | null;
  timeLogs: TimeLog[];
  deadline: ISODateTime | null;
  /** Earliest moment the task may be worked on. */
  availableFrom: ISODateTime | null;
  scheduledStart: ISODateTime | null;
  scheduledEnd: ISODateTime | null;
  /** Additional blocks if the task was split by the scheduler. */
  scheduledBlocks: { start: ISODateTime; end: ISODateTime }[];
  splittable: boolean;
  dependsOn: ID[];
  parentId: ID | null;
  links: TaskLinks;
  routineId: ID | null;
  /** Occurrence date for routine-generated tasks. */
  occurrenceDate: LocalDate | null;
  postponeCount: number;
  urgencyBoost: number; // 0–30 points, raised by automation
  completedAt: ISODateTime | null;
  /** Kanban column for project tasks; mirrors status but allows custom ordering. */
  order: number;
  sample?: boolean;
}

export type EventKind = 'fixed' | 'protected' | 'block' | 'study' | 'practice' | 'game' | 'exam' | 'class' | 'scheduled';

export interface Recurrence {
  freq: 'daily' | 'weekly';
  interval: number;
  weekdays: number[]; // for weekly
  until: LocalDate | null;
}

export interface CalendarEvent extends BaseEntity {
  title: string;
  kind: EventKind;
  start: ISODateTime;
  end: ISODateTime;
  allDay: boolean;
  category: string;
  location: string;
  notes: string;
  recurrence: Recurrence | null;
  /** Dates (YYYY-MM-DD) skipped for a recurring event. */
  exceptions: LocalDate[];
  protectedKind: ProtectedKind | null;
  /** Flexible blocks may be moved by the scheduler; fixed commitments never. */
  flexible: boolean;
  links: TaskLinks & { athleticSessionId?: ID; taskId?: ID };
}

export interface Routine extends BaseEntity {
  title: string;
  category: string;
  recurrence: Recurrence;
  preferredTime: string | null; // HH:mm
  durationMinutes: number;
  energy: EnergyLevel;
  importance: 1 | 2 | 3 | 4 | 5;
  active: boolean;
  links: TaskLinks;
  startDate: LocalDate;
}

/* ------------------------------------------------------------------ */
/* Objectives                                                           */
/* ------------------------------------------------------------------ */

export type GoalStatus = 'active' | 'paused' | 'completed' | 'abandoned';

export interface ReviewNote {
  id: ID;
  at: ISODateTime;
  text: string;
}

export interface Goal extends BaseEntity {
  title: string;
  description: string;
  category: string;
  status: GoalStatus;
  targetDate: LocalDate | null;
  importance: 1 | 2 | 3 | 4 | 5;
  reviewNotes: ReviewNote[];
  linkedProjectIds: ID[];
  linkedSkillTreeIds: ID[];
  completedAt: ISODateTime | null;
}

export interface Objective extends BaseEntity {
  goalId: ID;
  title: string;
  description: string;
  status: GoalStatus;
  weight: number;
  targetDate: LocalDate | null;
  reviewNotes: ReviewNote[];
  completedAt: ISODateTime | null;
  order: number;
}

/**
 * How a milestone is judged complete.
 * - manual: user marks it.
 * - tasks: all linked actions done (progress = done / total).
 * - metric: currentValue reaches targetValue.
 * - skill: linked skill node reaches a skill state.
 * - academic: linked academic record reaches a score percentage.
 */
export type CompletionCriteria =
  | { type: 'manual' }
  | { type: 'tasks' }
  | { type: 'metric'; unit: string; startValue: number; targetValue: number; currentValue: number }
  | { type: 'skill'; skillNodeId: ID; targetState: SkillState }
  | { type: 'academic'; academicRecordId: ID; targetPercent: number };

export interface Milestone extends BaseEntity {
  objectiveId: ID;
  title: string;
  description: string;
  weight: number;
  criteria: CompletionCriteria;
  dueDate: LocalDate | null;
  dependsOn: ID[];
  completedAt: ISODateTime | null;
  /** Manual completion flag (manual criteria only). */
  manualDone: boolean;
  order: number;
}

export interface ProgressSnapshot {
  id: ID;
  entityType: 'goal' | 'objective' | 'milestone' | 'skillNode' | 'project' | 'subject';
  entityId: ID;
  date: LocalDate;
  value: number; // 0–100
}

/* ------------------------------------------------------------------ */
/* Skill trees                                                          */
/* ------------------------------------------------------------------ */

export type SkillState = 'locked' | 'available' | 'learning' | 'practicing' | 'mastered';
export const SKILL_STATES: SkillState[] = ['locked', 'available', 'learning', 'practicing', 'mastered'];
export type MasteryRank = 'F' | 'E' | 'D' | 'C' | 'B' | 'A' | 'S' | 'SS';
export const MASTERY_RANKS: MasteryRank[] = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS'];

export interface SkillTree extends BaseEntity {
  title: string;
  description: string;
  category: string;
  domain: 'general' | 'athletic' | 'academic' | 'creative' | 'technical';
  useRanks: boolean;
}

export interface MasteryRequirement {
  id: ID;
  text: string;
  /**
   * assessment: needs a passing assessment with score ≥ target.
   * practice: needs at least `target` minutes of logged practice.
   * checklist: user ticks it with evidence.
   */
  type: 'assessment' | 'practice' | 'checklist';
  target: number;
  met: boolean;
  evidence: string;
}

export interface SkillResource {
  id: ID;
  title: string;
  url: string;
  noteId: ID | null;
}

export interface SkillNode extends BaseEntity {
  treeId: ID;
  title: string;
  description: string;
  position: { x: number; y: number };
  /** User-chosen progress state. 'locked'/'available' are derived from prerequisites. */
  state: SkillState;
  rank: MasteryRank | null;
  requirements: MasteryRequirement[];
  resources: SkillResource[];
  practiceMinutes: number;
  masteredAt: ISODateTime | null;
  history: { at: ISODateTime; from: SkillState; to: SkillState; reason: string }[];
}

export interface SkillDependency {
  id: ID;
  treeId: ID;
  /** Prerequisite node. */
  fromId: ID;
  /** Node that requires `fromId`. */
  toId: ID;
  createdAt: ISODateTime;
}

export interface SkillAssessment extends BaseEntity {
  nodeId: ID;
  date: LocalDate;
  score: number; // 0–100
  passed: boolean;
  rank: MasteryRank | null;
  assessor: string;
  notes: string;
}

/* ------------------------------------------------------------------ */
/* Projects                                                             */
/* ------------------------------------------------------------------ */

export type ProjectStatus = 'planning' | 'active' | 'paused' | 'completed' | 'archived';

export interface ProjectPhase {
  id: ID;
  name: string;
  status: 'pending' | 'active' | 'done';
  start: LocalDate | null;
  end: LocalDate | null;
}

export interface Project extends BaseEntity {
  title: string;
  description: string;
  status: ProjectStatus;
  category: string;
  color: string;
  deadline: LocalDate | null;
  phases: ProjectPhase[];
  dependsOn: ID[];
  goalId: ID | null;
  lastActivityAt: ISODateTime;
}

export type ProjectItemType = 'feature' | 'bug' | 'backlog';
export type ProjectItemStatus = 'open' | 'in_progress' | 'done' | 'wont_do';

export interface ProjectItem extends BaseEntity {
  projectId: ID;
  type: ProjectItemType;
  title: string;
  description: string;
  status: ProjectItemStatus;
  priority: 1 | 2 | 3 | 4 | 5;
  severity: 'low' | 'medium' | 'high' | 'critical' | null;
  phaseId: ID | null;
  dependsOn: ID[];
  completedAt: ISODateTime | null;
}

/* ------------------------------------------------------------------ */
/* Academics                                                            */
/* ------------------------------------------------------------------ */

export interface GradeWeight {
  id: ID;
  category: string; // e.g. Homework, Exams
  weight: number; // percent, weights should sum to 100
}

export interface Subject extends BaseEntity {
  name: string;
  code: string;
  color: string;
  teacher: string;
  weights: GradeWeight[];
  targetPercent: number | null;
  active: boolean;
  goalId: ID | null;
}

export type AcademicRecordType = 'assignment' | 'exam' | 'quiz' | 'project' | 'lab' | 'other';

export interface AcademicRecord extends BaseEntity {
  subjectId: ID;
  type: AcademicRecordType;
  title: string;
  /** Grading category matching a GradeWeight.category. */
  gradeCategory: string;
  dueAt: ISODateTime | null;
  status: 'upcoming' | 'in_progress' | 'submitted' | 'graded';
  score: number | null;
  maxScore: number | null;
  /** Total study/work minutes the user expects this needs. */
  estimateMinutes: number | null;
  difficulty: 1 | 2 | 3 | 4 | 5;
  notes: string;
}

/* ------------------------------------------------------------------ */
/* Athletics                                                            */
/* ------------------------------------------------------------------ */

export type AthleticSessionType = 'practice' | 'training' | 'skills' | 'conditioning' | 'recovery' | 'assessment';

export interface AthleticSession extends BaseEntity {
  date: LocalDate;
  type: AthleticSessionType;
  title: string;
  durationMinutes: number;
  /** Session RPE 1–10. */
  intensity: number;
  focus: string[];
  skillNodeIds: ID[];
  drills: { name: string; made?: number; attempted?: number; reps?: number; notes?: string }[];
  coachFeedback: string;
  reflection: string;
  teamCommitment: boolean;
}

export interface GameRecord extends BaseEntity {
  date: LocalDate;
  opponent: string;
  competition: string;
  home: boolean;
  teamScore: number | null;
  opponentScore: number | null;
  minutes: number | null;
  stats: Record<string, number>;
  coachFeedback: string;
  reflection: string;
}

export interface RecoveryCheckin extends BaseEntity {
  date: LocalDate;
  sleepHours: number | null;
  sleepQuality: 1 | 2 | 3 | 4 | 5 | null;
  soreness: 1 | 2 | 3 | 4 | 5 | null; // 5 = very sore
  energy: 1 | 2 | 3 | 4 | 5 | null;
  pain: boolean;
  painNotes: string;
  notes: string;
}

export interface AthleticReview extends BaseEntity {
  weekStart: LocalDate;
  wentWell: string;
  improve: string;
  nextFocus: string;
}

/* ------------------------------------------------------------------ */
/* Knowledge                                                            */
/* ------------------------------------------------------------------ */

export type NoteType = 'note' | 'resource' | 'idea';

export interface Note extends BaseEntity {
  title: string;
  body: string; // markdown
  type: NoteType;
  folder: string;
  tags: string[];
  pinned: boolean;
  url: string;
  /** Explicit links to records in other modules. */
  refs: EntityRef[];
  archived: boolean;
}

/** Note-to-note links parsed from [[wikilinks]]; rebuilt whenever a note is saved. */
export interface NoteLink {
  id: ID;
  fromId: ID;
  toId: ID;
  createdAt: ISODateTime;
}

/* ------------------------------------------------------------------ */
/* Journal                                                              */
/* ------------------------------------------------------------------ */

export type JournalType = 'daily' | 'weekly' | 'memory' | 'achievement';

export interface JournalEntry extends BaseEntity {
  date: LocalDate;
  type: JournalType;
  title: string;
  body: string;
  prompts: { prompt: string; answer: string }[];
  tags: string[];
  refs: EntityRef[];
}

/* ------------------------------------------------------------------ */
/* Automation                                                           */
/* ------------------------------------------------------------------ */

export type TriggerType =
  | 'task.created'
  | 'task.completed'
  | 'deadline.approaching'
  | 'calendar.updated'
  | 'milestone.completed'
  | 'skill.unlocked'
  | 'project.inactive'
  | 'review.scheduled';

export type ConditionOperator = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'exists';

export type Condition =
  | { kind: 'and'; children: Condition[] }
  | { kind: 'or'; children: Condition[] }
  | { kind: 'not'; child: Condition }
  | { kind: 'compare'; field: string; op: ConditionOperator; value: string | number | boolean | null };

export type ActionType =
  | 'task.create'
  | 'notify'
  | 'report.generate'
  | 'priority.recalculate'
  | 'task.boostUrgency'
  | 'schedule.suggest'
  | 'review.recommend'
  | 'study.recommend'
  | 'milestone.updateMetric';

export interface AutomationAction {
  id: ID;
  type: ActionType;
  params: Record<string, string | number | boolean | null>;
}

export interface AutomationRule extends BaseEntity {
  name: string;
  description: string;
  enabled: boolean;
  trigger: { type: TriggerType; params: Record<string, string | number | boolean | null> };
  condition: Condition | null;
  actions: AutomationAction[];
  cooldownMinutes: number;
  lastRunAt: ISODateTime | null;
  /** Last time-based evaluation; used to catch up missed triggers on reopen. */
  lastCheckedAt: ISODateTime | null;
}

export type ExecutionStatus = 'success' | 'skipped' | 'pending_approval' | 'approved' | 'declined' | 'failed';

export interface AutomationExecution {
  id: ID;
  ruleId: ID;
  ruleName: string;
  trigger: TriggerType;
  at: ISODateTime;
  status: ExecutionStatus;
  /** Prevents duplicate execution for the same rule + subject. */
  dedupeKey: string;
  /** Chain depth (automation-caused events increment it); capped to prevent loops. */
  depth: number;
  subject: EntityRef | null;
  details: string[];
  pendingActions: AutomationAction[];
  catchUp: boolean;
}

export interface AppNotification {
  id: ID;
  at: ISODateTime;
  title: string;
  body: string;
  source: 'automation' | 'core' | 'system';
  read: boolean;
  ref: EntityRef | null;
}

/* ------------------------------------------------------------------ */
/* GODSPEED Core records                                                */
/* ------------------------------------------------------------------ */

export type RecommendationStatus = 'pending' | 'accepted' | 'rejected' | 'postponed' | 'overridden' | 'expired';
export type RecommendationType = 'next_action' | 'schedule' | 'study_session' | 'review' | 'reschedule' | 'rest';

export interface FactorContribution {
  factor: keyof PriorityWeights;
  raw: number; // 0–100
  weight: number; // 0–1
  contribution: number; // raw × weight
  note: string;
}

export interface Recommendation {
  id: ID;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  type: RecommendationType;
  title: string;
  /** Subject of the recommendation (a task, a record, …). */
  subject: EntityRef | null;
  score: number;
  estimatedMinutes: number | null;
  reasoning: string[];
  constraints: string[];
  data: Record<string, unknown>;
  status: RecommendationStatus;
  source: 'decision' | 'scheduling' | 'automation' | 'insight';
  postponedUntil: ISODateTime | null;
  respondedAt: ISODateTime | null;
}

export interface DecisionLog {
  id: ID;
  at: ISODateTime;
  command: string;
  engine: string;
  summary: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  explanation: string[];
}

export interface FeedbackRecord {
  id: ID;
  at: ISODateTime;
  recommendationId: ID | null;
  subject: EntityRef | null;
  response: 'accepted' | 'rejected' | 'postponed' | 'overridden' | 'helpful' | 'unhelpful';
  reason: string;
  context: { hour: number; weekday: number; category: string | null; energy: string | null };
}

export interface LearnedPreference {
  /** e.g. `duration:category:Math`, `hours:category:Math`, `postpone:category:Admin` */
  key: string;
  label: string;
  kind: 'duration' | 'hours' | 'postpone' | 'acceptance' | 'explicit';
  value: number;
  /** Supporting stats (counts, histograms) for transparency. */
  stats: Record<string, number>;
  observations: number;
  source: 'inferred' | 'explicit';
  enabled: boolean;
  updatedAt: ISODateTime;
}

export interface ActivityLog {
  id: ID;
  at: ISODateTime;
  module: string;
  action: string;
  summary: string;
  ref: EntityRef | null;
}

export interface WeeklyReview {
  id: ID;
  createdAt: ISODateTime;
  weekStart: LocalDate;
  stats: Record<string, number>;
  highlights: string[];
  concerns: string[];
  userNotes: string;
}
