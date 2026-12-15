import type { Preferences, PriorityWeights, ProtectedTimeRule, StatDefinition, DashboardWidget } from './types';
import { SCHEMA_VERSION } from './db';
import { uid } from '@/lib/id';

export const DEFAULT_WEIGHTS: PriorityWeights = {
  deadline: 25,
  importance: 25,
  goal: 20,
  dependency: 15,
  context: 10,
  age: 5,
};

export const DEFAULT_DASHBOARD: DashboardWidget[] = [
  { type: 'briefing', visible: true },
  { type: 'nextAction', visible: true },
  { type: 'schedule', visible: true },
  { type: 'priorities', visible: true },
  { type: 'deadlines', visible: true },
  { type: 'objectives', visible: true },
  { type: 'projects', visible: true },
  { type: 'insights', visible: true },
  { type: 'academics', visible: false },
  { type: 'athletics', visible: false },
  { type: 'capture', visible: true },
  { type: 'activity', visible: true },
];

export const BASKETBALL_STATS: StatDefinition[] = [
  { key: 'pts', label: 'Points', higherIsBetter: true },
  { key: 'reb', label: 'Rebounds', higherIsBetter: true },
  { key: 'ast', label: 'Assists', higherIsBetter: true },
  { key: 'stl', label: 'Steals', higherIsBetter: true },
  { key: 'blk', label: 'Blocks', higherIsBetter: true },
  { key: 'tov', label: 'Turnovers', higherIsBetter: false },
  { key: 'fgm', label: 'FG made', higherIsBetter: true },
  { key: 'fga', label: 'FG attempted', higherIsBetter: true },
  { key: 'tpm', label: '3PT made', higherIsBetter: true },
  { key: 'tpa', label: '3PT attempted', higherIsBetter: true },
  { key: 'ftm', label: 'FT made', higherIsBetter: true },
  { key: 'fta', label: 'FT attempted', higherIsBetter: true },
];

export function defaultProtectedTime(): ProtectedTimeRule[] {
  const all = [0, 1, 2, 3, 4, 5, 6];
  return [
    { id: uid(), label: 'Sleep', kind: 'sleep', weekdays: all, start: '22:30', end: '07:00', enabled: true },
    { id: uid(), label: 'Lunch', kind: 'meal', weekdays: all, start: '12:30', end: '13:00', enabled: true },
    { id: uid(), label: 'Dinner', kind: 'meal', weekdays: all, start: '18:30', end: '19:15', enabled: true },
  ];
}

export const DEFAULT_CATEGORIES = ['Personal', 'School', 'Athletics', 'Projects', 'Health', 'Admin'];

export const DEFAULT_JOURNAL_PROMPTS = [
  'What went well today?',
  'What did I learn?',
  'What will I focus on tomorrow?',
];

export function defaultPreferences(now = new Date()): Preferences {
  const iso = now.toISOString();
  return {
    id: 'prefs',
    createdAt: iso,
    updatedAt: iso,
    schemaVersion: SCHEMA_VERSION,
    name: '',
    categories: [...DEFAULT_CATEGORIES],
    onboardingComplete: false,
    theme: { accent: '#69AAFF', density: 'comfortable', reducedMotion: false, fontScale: 1, highContrast: false },
    dashboard: DEFAULT_DASHBOARD.map((w) => ({ ...w })),
    priorityWeights: { ...DEFAULT_WEIGHTS },
    planning: {
      dayStart: '07:00',
      dayEnd: '22:00',
      defaultTaskMinutes: 30,
      allowSplitting: true,
      minBlockMinutes: 20,
      bufferMinutes: 5,
      maxFocusMinutesPerDay: 360,
      preferMornings: false,
      workingDays: [0, 1, 2, 3, 4, 5, 6],
      deadlineHorizonDays: 14,
    },
    protectedTime: defaultProtectedTime(),
    learning: { enabled: true, alpha: 0.2, minObservations: 3, maxAdjustRatio: 2 },
    athletics: { sport: 'Basketball', stats: BASKETBALL_STATS.map((s) => ({ ...s })), weeklyLoadCeiling: 3000 },
    journalPrompts: [...DEFAULT_JOURNAL_PROMPTS],
  };
}
