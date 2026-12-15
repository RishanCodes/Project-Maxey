/**
 * ENGINE V — Adaptive Learning Engine
 *
 * Lightweight statistics only: exponentially weighted moving averages, counts and histograms.
 * It never claims to understand the user; it reports what it measured.
 *
 * Duration model (per category, and per task kind):
 *   ratio estimate  r ← α·(actual / estimated) + (1 − α)·r     (when the task had an estimate)
 *   minute estimate m ← α·actual + (1 − α)·m                      (always)
 * Learned values are used only after `minObservations` and only within
 * [1 / maxAdjustRatio, maxAdjustRatio] of the user's estimate (bounded adjustment).
 * Explicit (user-set) preferences override inferred ones.
 */
import type { LearnedPreference, Preferences, Task, FeedbackRecord } from '@/db/types';
import { clamp, round } from '@/lib/time';

export function ewma(previous: number | null | undefined, actual: number, alpha: number): number {
  if (previous == null || !Number.isFinite(previous)) return actual;
  return alpha * actual + (1 - alpha) * previous;
}

export const durationKey = (scope: 'category' | 'kind', value: string) => `duration:${scope}:${value}`;
export const hoursKey = (category: string) => `hours:category:${category}`;
export const postponeKey = (category: string) => `postpone:category:${category}`;
export const acceptanceKey = (type: string) => `acceptance:${type}`;

/** Returns the updated duration preference after observing one completed task. */
export function observeDuration(
  prev: LearnedPreference | undefined,
  key: string,
  label: string,
  estimate: number | null,
  actual: number,
  alpha: number,
  nowIso: string,
): LearnedPreference {
  const stats = { ...(prev?.stats ?? {}) };
  stats.minutesEwma = ewma(stats.minutesEwma, actual, alpha);
  stats.count = (stats.count ?? 0) + 1;
  stats.totalActual = (stats.totalActual ?? 0) + actual;
  if (estimate && estimate > 0) {
    const ratio = actual / estimate;
    stats.ratioEwma = ewma(stats.ratioEwma, ratio, alpha);
    stats.ratioCount = (stats.ratioCount ?? 0) + 1;
    stats.totalEstimated = (stats.totalEstimated ?? 0) + estimate;
    stats.absErrorSum = (stats.absErrorSum ?? 0) + Math.abs(actual - estimate);
  }
  const inferredValue = stats.ratioEwma ?? 1;
  const explicit = prev?.source === 'explicit';
  return {
    key,
    label,
    kind: 'duration',
    value: explicit ? prev!.value : round(inferredValue, 3),
    stats,
    observations: (prev?.observations ?? 0) + 1,
    source: explicit ? 'explicit' : 'inferred',
    enabled: prev?.enabled ?? true,
    updatedAt: nowIso,
  };
}

export interface LearnedEstimate {
  minutes: number;
  base: number;
  source: 'user' | 'learned' | 'default' | 'learned-default';
  explanation: string;
}

/** Realistic duration for a task, combining the user's estimate with learned bias. */
export function estimateDuration(task: Pick<Task, 'estimateMinutes' | 'category' | 'kind' | 'actualMinutes' | 'timeLogs'>, prefs: Preferences, learned: Map<string, LearnedPreference>): LearnedEstimate {
  const cfg = prefs.learning;
  const catPref = learned.get(durationKey('category', task.category));
  const kindPref = learned.get(durationKey('kind', task.kind));
  const usable = (p?: LearnedPreference) => !!p && cfg.enabled && p.enabled && (p.source === 'explicit' || (p.stats.ratioCount ?? p.observations) >= cfg.minObservations);
  const spent = task.timeLogs.reduce((a, b) => a + b.minutes, 0);

  if (task.estimateMinutes && task.estimateMinutes > 0) {
    const base = task.estimateMinutes;
    const pref = usable(catPref) && catPref!.stats.ratioEwma != null ? catPref : usable(kindPref) && kindPref!.stats.ratioEwma != null ? kindPref : undefined;
    if (pref) {
      const ratio = clamp(pref.value, 1 / cfg.maxAdjustRatio, cfg.maxAdjustRatio);
      const minutes = Math.max(5, Math.round(base * ratio) - spent);
      const pct = Math.round((ratio - 1) * 100);
      return {
        minutes,
        base,
        source: 'learned',
        explanation:
          Math.abs(pct) < 5
            ? `Your ${pref.label} estimates have been accurate (${pref.observations} observations), so your ${base}-min estimate is used.`
            : `${pref.label} tasks have taken ${Math.abs(pct)}% ${pct > 0 ? 'longer' : 'less time'} than estimated across ${pref.observations} observations, so ${base} min is adjusted to ${Math.round(base * ratio)} min${pref.source === 'explicit' ? ' (your setting)' : ''}.`,
      };
    }
    return { minutes: Math.max(5, base - spent), base, source: 'user', explanation: `Using your estimate of ${base} min.` };
  }
  const pref = usable(catPref) ? catPref : usable(kindPref) ? kindPref : undefined;
  if (pref && pref.stats.minutesEwma) {
    const m = Math.round(pref.stats.minutesEwma);
    return { minutes: Math.max(5, m - spent), base: m, source: 'learned-default', explanation: `No estimate set; ${pref.label} tasks have averaged about ${m} min (weighted average of ${pref.observations}).` };
  }
  const d = prefs.planning.defaultTaskMinutes;
  return { minutes: Math.max(5, d - spent), base: d, source: 'default', explanation: `No estimate set; using the default of ${d} min.` };
}

/** Completion-hour histogram per category (24 bins). */
export function observeHour(prev: LearnedPreference | undefined, category: string, hour: number, nowIso: string): LearnedPreference {
  const stats = { ...(prev?.stats ?? {}) };
  stats[`h${hour}`] = (stats[`h${hour}`] ?? 0) + 1;
  const peak = peakHour(stats);
  const explicit = prev?.source === 'explicit';
  return {
    key: hoursKey(category),
    label: `${category} working hours`,
    kind: 'hours',
    value: explicit ? prev!.value : peak ?? hour,
    stats,
    observations: (prev?.observations ?? 0) + 1,
    source: explicit ? 'explicit' : 'inferred',
    enabled: prev?.enabled ?? true,
    updatedAt: nowIso,
  };
}

export function peakHour(stats: Record<string, number>): number | null {
  let best: number | null = null;
  let bestCount = 0;
  for (let h = 0; h < 24; h++) {
    const c = stats[`h${h}`] ?? 0;
    if (c > bestCount) {
      best = h;
      bestCount = c;
    }
  }
  return best;
}

/** 0–100 score of how well an hour matches observed working hours for a category (±2 h window). */
export function hourSuitability(pref: LearnedPreference | undefined, hour: number, minObservations: number): number | null {
  if (!pref || !pref.enabled) return null;
  if (pref.source === 'explicit') {
    const d = Math.min(Math.abs(hour - pref.value), 24 - Math.abs(hour - pref.value));
    return clamp(100 - d * 20, 0, 100);
  }
  if (pref.observations < minObservations) return null;
  let near = 0;
  for (let k = -2; k <= 2; k++) near += pref.stats[`h${(hour + k + 24) % 24}`] ?? 0;
  return clamp((near / pref.observations) * 100, 0, 100);
}

export function observePostpone(prev: LearnedPreference | undefined, category: string, postponed: boolean, nowIso: string): LearnedPreference {
  const stats = { ...(prev?.stats ?? {}) };
  stats.postponed = (stats.postponed ?? 0) + (postponed ? 1 : 0);
  stats.total = (stats.total ?? 0) + 1;
  const explicit = prev?.source === 'explicit';
  return {
    key: postponeKey(category),
    label: `${category} postponement rate`,
    kind: 'postpone',
    value: explicit ? prev!.value : round(stats.postponed / stats.total, 3),
    stats,
    observations: stats.total,
    source: explicit ? 'explicit' : 'inferred',
    enabled: prev?.enabled ?? true,
    updatedAt: nowIso,
  };
}

export function observeAcceptance(prev: LearnedPreference | undefined, type: string, response: FeedbackRecord['response'], nowIso: string): LearnedPreference {
  const stats = { ...(prev?.stats ?? {}) };
  stats[response] = (stats[response] ?? 0) + 1;
  stats.total = (stats.total ?? 0) + 1;
  const acc = (stats.accepted ?? 0) / stats.total;
  const explicit = prev?.source === 'explicit';
  return {
    key: acceptanceKey(type),
    label: `${type.replace(/_/g, ' ')} acceptance`,
    kind: 'acceptance',
    value: explicit ? prev!.value : round(acc, 3),
    stats,
    observations: stats.total,
    source: explicit ? 'explicit' : 'inferred',
    enabled: prev?.enabled ?? true,
    updatedAt: nowIso,
  };
}

/** Human-readable description of a learned preference for the inspection UI. */
export function describePreference(p: LearnedPreference, minObservations: number): string {
  const active = p.source === 'explicit' || p.observations >= minObservations;
  const status = !p.enabled ? 'Disabled' : active ? 'Active' : `Collecting data (${p.observations}/${minObservations})`;
  switch (p.kind) {
    case 'duration': {
      const r = p.value;
      const pct = Math.round((r - 1) * 100);
      const avg = p.stats.minutesEwma ? ` Weighted average duration ${Math.round(p.stats.minutesEwma)} min.` : '';
      return `${status}. ${p.stats.ratioCount ? `Actual ÷ estimated ≈ ${r.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct}%).` : 'No estimates to compare yet.'}${avg}`;
    }
    case 'hours':
      return `${status}. Most completions around ${String(p.value).padStart(2, '0')}:00 (${p.observations} completions recorded).`;
    case 'postpone':
      return `${status}. Postponed ${p.stats.postponed ?? 0} of ${p.stats.total ?? 0} times (${Math.round(p.value * 100)}%).`;
    case 'acceptance':
      return `${status}. Accepted ${p.stats.accepted ?? 0} of ${p.stats.total ?? 0} recommendations (${Math.round(p.value * 100)}%).`;
    default:
      return `${status}. Value ${p.value}.`;
  }
}
