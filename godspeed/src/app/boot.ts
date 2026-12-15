import { getPrefs } from '@/db/repo';
import { materializeRoutines } from '@/db/repo/calendar';
import { startAutomation } from '@/core/automationRuntime';
import { db, currentWorkspace } from '@/db/db';

/**
 * Start-up: make sure preferences exist, generate routine occurrences for the coming week,
 * ask the browser to keep storage persistent, and start the automation runtime (which also
 * catches up on time-based triggers missed while the app was closed).
 */
export async function boot(): Promise<void> {
  try {
    await db.open();
    if (currentWorkspace() === 'example' && (await db.tasks.count()) === 0) {
      const { seedExampleData } = await import('@/db/sample');
      await seedExampleData();
    }
    const prefs = await getPrefs();
    applyTheme(prefs.theme);
    await materializeRoutines(new Date(), 7);
    startAutomation();
    if (navigator.storage?.persist) void navigator.storage.persist().catch(() => undefined);
  } catch (e) {
    console.error('[GODSPEED] boot failed', e);
  }
}

export function applyTheme(theme: { accent: string; reducedMotion: boolean; fontScale: number; highContrast: boolean; density: string }) {
  const root = document.documentElement;
  root.style.setProperty('--accent', theme.accent || '#69AAFF');
  root.style.setProperty('--font-scale', String(theme.fontScale || 1));
  root.classList.toggle('reduce-motion', !!theme.reducedMotion);
  root.classList.toggle('high-contrast', !!theme.highContrast);
  root.classList.toggle('compact', theme.density === 'compact');
}
