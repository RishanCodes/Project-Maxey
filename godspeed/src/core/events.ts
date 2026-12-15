/**
 * In-app domain event bus. The repository emits events after its transactions commit;
 * the Automation Engine (and anything else) subscribes. Events carry a `depth` so that
 * events caused by automations can be traced and loops cut off.
 */
import type { EntityRef } from '@/db/types';

export type DomainEventType =
  | 'task.created'
  | 'task.updated'
  | 'task.completed'
  | 'task.deleted'
  | 'calendar.updated'
  | 'milestone.completed'
  | 'skill.unlocked'
  | 'skill.mastered'
  | 'project.updated'
  | 'academic.updated'
  | 'athletic.logged'
  | 'data.changed';

export interface DomainEvent {
  type: DomainEventType;
  at: string;
  ref: EntityRef | null;
  payload: Record<string, unknown>;
  /** 0 for user actions; automation-caused events have depth ≥ 1. */
  depth: number;
}

type Listener = (e: DomainEvent) => void | Promise<void>;
const listeners = new Set<Listener>();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let muted = 0;
/** Suppress events (used during bulk restore and example-data seeding). */
export async function withEventsMuted<T>(fn: () => Promise<T>): Promise<T> {
  muted++;
  try {
    return await fn();
  } finally {
    muted--;
  }
}

export async function emit(type: DomainEventType, ref: EntityRef | null, payload: Record<string, unknown> = {}, depth = 0): Promise<void> {
  if (muted > 0) return;
  const e: DomainEvent = { type, at: new Date().toISOString(), ref, payload, depth };
  for (const l of [...listeners]) {
    try {
      await l(e);
    } catch (err) {
      console.error('[GODSPEED] event listener failed', type, err);
    }
  }
}
