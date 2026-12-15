import Dexie, { type EntityTable, type Table } from 'dexie';
import type {
  AcademicRecord,
  ActivityLog,
  AppNotification,
  AthleticReview,
  AthleticSession,
  AutomationExecution,
  AutomationRule,
  CalendarEvent,
  DecisionLog,
  FeedbackRecord,
  GameRecord,
  Goal,
  JournalEntry,
  LearnedPreference,
  Milestone,
  Note,
  NoteLink,
  Objective,
  Preferences,
  ProgressSnapshot,
  Project,
  ProjectItem,
  Recommendation,
  RecoveryCheckin,
  Routine,
  SkillAssessment,
  SkillDependency,
  SkillNode,
  SkillTree,
  Subject,
  Task,
  WeeklyReview,
} from './types';

export const SCHEMA_VERSION = 1;

/** Names of the two isolated workspaces. Example data never touches the real database. */
export const REAL_DB_NAME = 'godspeed-os';
export const DEMO_DB_NAME = 'godspeed-os-example';

export class GodspeedDB extends Dexie {
  preferences!: Table<Preferences, string>;
  tasks!: EntityTable<Task, 'id'>;
  events!: EntityTable<CalendarEvent, 'id'>;
  routines!: EntityTable<Routine, 'id'>;
  goals!: EntityTable<Goal, 'id'>;
  objectives!: EntityTable<Objective, 'id'>;
  milestones!: EntityTable<Milestone, 'id'>;
  progressSnapshots!: EntityTable<ProgressSnapshot, 'id'>;
  skillTrees!: EntityTable<SkillTree, 'id'>;
  skillNodes!: EntityTable<SkillNode, 'id'>;
  skillDependencies!: EntityTable<SkillDependency, 'id'>;
  skillAssessments!: EntityTable<SkillAssessment, 'id'>;
  projects!: EntityTable<Project, 'id'>;
  projectItems!: EntityTable<ProjectItem, 'id'>;
  subjects!: EntityTable<Subject, 'id'>;
  academicRecords!: EntityTable<AcademicRecord, 'id'>;
  athleticSessions!: EntityTable<AthleticSession, 'id'>;
  gameRecords!: EntityTable<GameRecord, 'id'>;
  recoveryCheckins!: EntityTable<RecoveryCheckin, 'id'>;
  athleticReviews!: EntityTable<AthleticReview, 'id'>;
  notes!: EntityTable<Note, 'id'>;
  noteLinks!: EntityTable<NoteLink, 'id'>;
  journalEntries!: EntityTable<JournalEntry, 'id'>;
  automationRules!: EntityTable<AutomationRule, 'id'>;
  automationExecutions!: EntityTable<AutomationExecution, 'id'>;
  notifications!: EntityTable<AppNotification, 'id'>;
  recommendations!: EntityTable<Recommendation, 'id'>;
  decisionLogs!: EntityTable<DecisionLog, 'id'>;
  feedback!: EntityTable<FeedbackRecord, 'id'>;
  learnedPreferences!: Table<LearnedPreference, string>;
  activityLogs!: EntityTable<ActivityLog, 'id'>;
  weeklyReviews!: EntityTable<WeeklyReview, 'id'>;

  constructor(name: string) {
    super(name);
    // Schema v1. Add `this.version(2).stores({...}).upgrade(tx => ...)` for future migrations;
    // never edit an existing version's index list after release.
    this.version(1).stores({
      preferences: 'id',
      tasks: 'id, status, deadline, scheduledStart, parentId, routineId, [routineId+occurrenceDate], links.projectId, links.milestoneId, links.subjectId, links.academicRecordId, links.skillNodeId, completedAt, updatedAt',
      events: 'id, start, end, kind',
      routines: 'id',
      goals: 'id, status',
      objectives: 'id, goalId',
      milestones: 'id, objectiveId',
      progressSnapshots: 'id, [entityType+entityId], date',
      skillTrees: 'id',
      skillNodes: 'id, treeId',
      skillDependencies: 'id, treeId, fromId, toId',
      skillAssessments: 'id, nodeId, date',
      projects: 'id, status',
      projectItems: 'id, projectId, type, status',
      subjects: 'id',
      academicRecords: 'id, subjectId, dueAt, status',
      athleticSessions: 'id, date, type',
      gameRecords: 'id, date',
      recoveryCheckins: 'id, &date',
      athleticReviews: 'id, &weekStart',
      notes: 'id, folder, type, updatedAt, *tags',
      noteLinks: 'id, fromId, toId',
      journalEntries: 'id, date, type, *tags',
      automationRules: 'id',
      automationExecutions: 'id, ruleId, at, dedupeKey, status',
      notifications: 'id, at',
      recommendations: 'id, createdAt, status, type',
      decisionLogs: 'id, at',
      feedback: 'id, at, recommendationId',
      learnedPreferences: 'key, kind',
      activityLogs: 'id, at, module',
      weeklyReviews: 'id, &weekStart',
    });
  }
}

/** Every table name, used by backup/restore and integrity checks. */
export const TABLES = [
  'preferences',
  'tasks',
  'events',
  'routines',
  'goals',
  'objectives',
  'milestones',
  'progressSnapshots',
  'skillTrees',
  'skillNodes',
  'skillDependencies',
  'skillAssessments',
  'projects',
  'projectItems',
  'subjects',
  'academicRecords',
  'athleticSessions',
  'gameRecords',
  'recoveryCheckins',
  'athleticReviews',
  'notes',
  'noteLinks',
  'journalEntries',
  'automationRules',
  'automationExecutions',
  'notifications',
  'recommendations',
  'decisionLogs',
  'feedback',
  'learnedPreferences',
  'activityLogs',
  'weeklyReviews',
] as const;

export type TableName = (typeof TABLES)[number];

const WORKSPACE_KEY = 'godspeed.workspace';

function initialWorkspace(): 'real' | 'example' {
  try {
    return globalThis.localStorage?.getItem(WORKSPACE_KEY) === 'example' ? 'example' : 'real';
  } catch {
    return 'real';
  }
}

let workspace: 'real' | 'example' = initialWorkspace();

/** The active database. Re-assigned only by `switchWorkspace` (which reloads the app). */
export let db = new GodspeedDB(workspace === 'example' ? DEMO_DB_NAME : REAL_DB_NAME);

export function currentWorkspace() {
  return workspace;
}

/** For tests: point the module at a fresh database. */
export function openDatabase(name: string) {
  db.close();
  db = new GodspeedDB(name);
  workspace = name === DEMO_DB_NAME ? 'example' : 'real';
  return db;
}

export function setWorkspacePreference(next: 'real' | 'example') {
  try {
    globalThis.localStorage?.setItem(WORKSPACE_KEY, next);
  } catch {
    /* storage unavailable */
  }
}
