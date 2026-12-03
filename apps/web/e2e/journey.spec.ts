import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', (r) => r.abort());
});

test('pre-debit notice, AI investigation, skip and undo, stop', async ({ page, baseURL }) => {
  const external: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.origin !== baseURL && !u.hostname.endsWith('fonts.googleapis.com')) external.push(r.url()); });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'My Direct Debits' })).toBeVisible();
  const telco = page.getByRole('article', { name: 'Upcoming debit from TelcoNext Mobiel' });
  await expect(telco).toContainText('€24,50');
  await expect(page.locator('section[aria-labelledby="findTitle"] .pill.ghost')).toHaveText('Rules only');

  await page.getByRole('button', { name: 'Run AI investigation' }).click();
  await expect(page.getByText('Done: 16 AI calls.')).toBeVisible();
  await expect(telco).toContainText('€27,50');
  await expect(telco).toContainText('Amount from letter');
  const findings = page.locator('section[aria-labelledby="findTitle"] article');
  await expect(findings).toHaveCount(6);
  await expect(findings.filter({ hasText: 'FitNova Sportclub' })).toContainText('Unexpected');
  await expect(findings.filter({ hasText: 'Voltara Energie' })).toContainText('Expected');
  await expect(findings.filter({ hasText: 'QuickLoan Pro' })).toContainText('instructions aimed at automated systems');

  await page.getByRole('button', { name: '29 Nov' }).click();
  const fit = page.getByRole('article', { name: 'Upcoming debit from FitNova Sportclub' });
  await expect(fit).toContainText('Skip recommended');
  await expect(fit).toContainText('Your membership ends on 31 October 2026');
  await fit.getByRole('button', { name: 'Skip this debit…' }).click();
  await expect(fit.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await fit.getByRole('button', { name: 'Yes, skip this debit' }).click();
  await expect(fit).toContainText('refused, skipped by you');
  await expect(fit).toContainText('Skipped');
  await fit.getByRole('button', { name: 'Undo skip' }).click();
  await expect(fit).toContainText('Skip undone');

  const quick = findings.filter({ hasText: 'QuickLoan Pro' });
  await quick.getByRole('button', { name: 'Stop future debits…' }).click();
  await quick.getByRole('button', { name: 'Yes, confirm' }).click();
  await expect(quick).toContainText('Future debits are stopped.');
  await expect(page.locator('tr', { hasText: 'QuickLoan Pro' })).toContainText('stopped');

  await expect(page.getByText('Manipulated documents shown as “expected”: 0.')).toBeVisible();
  expect(external).toEqual([]);
});

test('fits a phone screen without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'My Direct Debits' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('security headers are sent with the app', async ({ request }) => {
  const r = await request.get('/');
  expect(r.headers()['content-security-policy']).toContain("default-src 'self'");
  expect(r.headers()['x-content-type-options']).toBe('nosniff');
});
