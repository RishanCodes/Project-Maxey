import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/db';
import { buildContext, type ContextSnapshot } from '@/core/engines/context';

/** Current time, refreshed on an interval so time-dependent computations stay fresh. */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function usePrefs() {
  return useLiveQuery(() => db.preferences.get('prefs'));
}

/** Live Context Engine snapshot: recomputed whenever any underlying record changes. */
export function useCoreContext(): ContextSnapshot | undefined {
  const now = useNow();
  return useLiveQuery(() => buildContext(new Date()), [now.getTime()]);
}

export function useTable<T>(fn: () => Promise<T>, deps: unknown[] = []): T | undefined {
  return useLiveQuery(fn, deps);
}
