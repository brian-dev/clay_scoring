import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

test('locking an event leads to its shoot report, to read, print and download', async ({ page }) => {
  await page.goto('/admin/demo-event/report');
  await expect(page.getByText('So far.')).toBeVisible();

  await page.getByRole('link', { name: 'Event', exact: true }).click();
  await page.getByLabel('Status').selectOption('locked');
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByRole('status')).toContainText('The shoot report is ready on the Report tab.');
  await page.getByRole('link', { name: 'See the shoot report' }).click();

  await expect(page.getByText('Final results')).toBeVisible();
  await expect(page.getByText('Sample scores: nothing has been scored in this demo yet.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Winners' })).toContainText('Overall');
  await expect(page.getByRole('region', { name: 'Stations and targets' })).toContainText('Springing teal');
  await expect(page.getByRole('region', { name: 'How the day ran' })).toContainText('Slowest station');
  await expect(page.getByRole('region', { name: 'Side games' })).toContainText('$80');
  await expect(page.getByRole('region', { name: 'Compared with past shoots' })).toContainText('Cedar Creek Classic 2026');

  const [scores] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download scores' }).click()]);
  expect(scores.suggestedFilename()).toBe('Cedar Creek Classic 2027-04-10 scores.csv');
  const text = readFileSync(await scores.path(), 'utf8');
  expect(text).toContain('Place,First name,Last name');
  expect(text).toContain('Delgado');
  const [money] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download side game money' }).click()]);
  expect(readFileSync(await money.path(), 'utf8')).toContain('Total,,80');

  // Printed: the report only, without the tabs or buttons.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('heading', { name: 'Cedar Creek Classic' })).toBeVisible();
  await expect(page.locator('.admin-tabs')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Download scores' })).toBeHidden();
});

test('the report fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/demo-event/report');
  await expect(page.getByRole('region', { name: 'Winners' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
