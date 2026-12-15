import { test, expect } from '@playwright/test';
import { blockExternal, capture, skipOnboarding, trackErrors } from './helpers';

test('guided setup creates only what was entered, and data survives a reload', async ({ page }) => {
  const external: string[] = [];
  await blockExternal(page, external);
  const errors = trackErrors(page);
  await page.goto('./#/');
  await expect(page).toHaveURL(/onboarding/);
  await page.getByRole('button', { name: 'Start setup' }).click();
  await page.getByPlaceholder('Your name').fill('Test Person');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Add a commitment' }).click();
  await page.getByPlaceholder('e.g. School').fill('Team practice');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Add goal' }).click();
  await page.getByPlaceholder('e.g. Make the varsity team').fill('Run a 5k');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByText(/Test Person/)).toBeVisible();

  await page.goto('./#/objectives');
  await expect(page.getByText('Run a 5k').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Run a 5k').first()).toBeVisible();
  // Exactly one goal: nothing was invented.
  const goals = await page.evaluate(async () => {
    const req = indexedDB.open('godspeed-os');
    const db: IDBDatabase = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    return new Promise<number>((r) => {
      const q = db.transaction('goals').objectStore('goals').count();
      q.onsuccess = () => r(q.result);
    });
  });
  expect(goals).toBe(1);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('captured task appears in the planner and Command Centre and persists after reload', async ({ page }) => {
  const external: string[] = [];
  await blockExternal(page, external);
  const errors = trackErrors(page);
  await skipOnboarding(page);
  await capture(page, 'Write lab report !5 ~45m @tomorrow');
  await page.goto('./#/planner');
  await expect(page.getByText('Write lab report').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Write lab report').first()).toBeVisible();
  await page.goto('./#/');
  await expect(page.getByText('Write lab report').first()).toBeVisible();
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('backup round-trip: export, wipe, restore reproduces the data', async ({ page }) => {
  const errors = trackErrors(page);
  await skipOnboarding(page);
  await capture(page, 'Backup me !3 @tomorrow');
  await page.goto('./#/planner');
  await expect(page.getByText('Backup me').first()).toBeVisible();
  await page.goto('./#/settings?tab=data');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()]);
  const file = test.info().outputPath('backup.json');
  await dl.saveAs(file);

  await page.getByRole('checkbox', { name: /Tasks, calendar and routines/ }).check();
  await page.getByRole('button', { name: 'Delete selected' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.goto('./#/planner');
  await expect(page.getByText('Backup me')).toHaveCount(0);

  await page.goto('./#/settings?tab=data');
  await page.getByLabel('Backup file').setInputFiles(file);
  await expect(page.getByTestId('restore-preview')).toContainText('valid backup');
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByText('Restore complete')).toBeVisible();
  await page.waitForEvent('load');
  await page.goto('./#/planner');
  await expect(page.getByText('Backup me').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('invalid backup files are rejected before anything changes', async ({ page }) => {
  await skipOnboarding(page);
  await page.goto('./#/settings?tab=data');
  await page.getByLabel('Backup file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'other', tables: {} })) });
  await expect(page.getByTestId('restore-preview')).toContainText('cannot be restored');
  await expect(page.getByRole('button', { name: 'Restore', exact: true })).toBeDisabled();
});

test('every module opens without errors and without external requests', async ({ page }) => {
  const external: string[] = [];
  await blockExternal(page, external);
  const errors = trackErrors(page);
  await page.addInitScript(() => localStorage.setItem('godspeed.workspace', 'example'));
  for (const route of ['/', '/core', '/planner', '/objectives', '/skills', '/projects', '/academics', '/athletics', '/knowledge', '/journal', '/analytics', '/automation', '/settings']) {
    await page.goto('./#' + route);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForTimeout(400);
    await expect(page.getByText('Page not found')).toHaveCount(0);
  }
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('works offline after the first visit (service worker)', async ({ page, context }) => {
  await skipOnboarding(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // Reload once so the page is controlled by the service worker.
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Command Centre').first()).toBeVisible();
  await page.goto('./#/analytics');
  await expect(page.getByRole('heading', { name: /Analytics/ })).toBeVisible();
  await capture(page, 'Offline task');
  await page.goto('./#/planner');
  await expect(page.getByText('Offline task').first()).toBeVisible();
  await context.setOffline(false);
});
