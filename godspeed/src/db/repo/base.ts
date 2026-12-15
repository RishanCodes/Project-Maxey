import { db } from '../db';
import { defaultPreferences } from '../defaults';
import type { ActivityLog, EntityRef, Preferences } from '../types';
import { uid } from '@/lib/id';

export interface WriteOptions {
  /** Event depth (automation-caused writes pass depth ≥ 1). */
  depth?: number;
  /** Skip the activity log entry (used for bulk/system writes). */
  silent?: boolean;
  now?: Date;
}

export function stamp<T extends object>(data: T, now = new Date()): T & { id: string; createdAt: string; updatedAt: string } {
  const iso = now.toISOString();
  return { id: uid(), createdAt: iso, updatedAt: iso, ...data } as T & { id: string; createdAt: string; updatedAt: string };
}

export async function logActivity(module: string, action: string, summary: string, ref: EntityRef | null = null, now = new Date()): Promise<void> {
  const entry: ActivityLog = { id: uid(), at: now.toISOString(), module, action, summary, ref };
  await db.activityLogs.add(entry);
}

let prefsCache: Preferences | null = null;

export async function getPrefs(): Promise<Preferences> {
  const p = await db.preferences.get('prefs');
  if (p) {
    prefsCache = p;
    return p;
  }
  const d = defaultPreferences();
  await db.preferences.put(d);
  prefsCache = d;
  return d;
}

export function cachedPrefs(): Preferences | null {
  return prefsCache;
}

export async function updatePrefs(patch: Partial<Preferences> | ((p: Preferences) => Partial<Preferences>)): Promise<Preferences> {
  return db.transaction('rw', db.preferences, async () => {
    const cur = await getPrefs();
    const changes = typeof patch === 'function' ? patch(cur) : patch;
    const next: Preferences = { ...cur, ...changes, id: 'prefs', updatedAt: new Date().toISOString() };
    await db.preferences.put(next);
    prefsCache = next;
    return next;
  });
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function requireText(value: string | undefined | null, field: string): string {
  const v = (value ?? '').trim();
  if (!v) throw new ValidationError(`${field} is required.`);
  return v;
}
