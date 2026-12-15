import { test, expect } from '@playwright/test';
import { trackErrors } from './helpers';

const ROUTES = ['/', '/core', '/planner', '/objectives', '/skills', '/projects', '/academics', '/athletics', '/knowledge', '/journal', '/analytics', '/automation', '/settings'];

test('mobile layouts have no horizontal overflow and the bottom navigation works', async ({ page }) => {
  const errors = trackErrors(page);
  await page.addInitScript(() => localStorage.setItem('godspeed.workspace', 'example'));
  for (const route of ROUTES) {
    await page.goto('./#' + route);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForTimeout(500);
    // Elements that stick out past the viewport, ignoring ones inside their own scroll area.
    const offenders = await page.evaluate(() => {
      const main = document.querySelector('main')!;
      const scrolls = (el: Element | null): boolean => {
        for (let e = el?.parentElement; e && e !== main; e = e.parentElement) {
          const o = getComputedStyle(e).overflowX;
          if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true;
        }
        return false;
      };
      return [...main.querySelectorAll('*')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.right > window.innerWidth + 1 && !scrolls(el);
        })
        .slice(0, 5)
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} "${(el.textContent ?? '').slice(0, 30)}"`);
    });
    expect.soft(offenders, `horizontal overflow on ${route}`).toEqual([]);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  }
  await page.goto('./#/');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await nav.getByRole('link', { name: /Planner/ }).click();
  await expect(page).toHaveURL(/planner/);
  expect(errors).toEqual([]);
});
