import { expect, type Page } from '@playwright/test';

/** Fail the test on any request that leaves the local origin (no external AI or analytics calls). */
export async function blockExternal(page: Page, external: string[]) {
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost' || url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
}

export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return errors;
}

/** Real workspace with guided setup skipped. */
export async function skipOnboarding(page: Page) {
  await page.goto('./#/');
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/#\/$/);
}

export async function useExample(page: Page) {
  await page.addInitScript(() => localStorage.setItem('godspeed.workspace', 'example'));
}

export async function capture(page: Page, text: string) {
  await page.getByRole('button', { name: /^Capture/ }).first().click();
  const input = page.getByRole('dialog').getByLabel('Capture text');
  await input.fill(text);
  await input.press('Enter');
}
