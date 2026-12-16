import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

test("an organizer gives the event the Slayin' Clays look, and the boards follow", async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: /Cedar Creek Classic/ }).click();
  await page.getByRole('link', { name: 'Look & branding' }).click();

  // Birdline's own look until a theme is picked; picking one previews it at once.
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'birdline');
  await page.locator('.theme-card', { hasText: 'Frontier' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'frontier');

  await page.getByLabel('Title in the header').fill("Slayin' Clays");
  await page.getByLabel('Tagline (TV ticker)').fill('Benefiting the Poth FFA and Poth shooting teams');
  await page.getByLabel(/Sponsor names/).fill('Title sponsor\nScoring sponsor');
  await page.getByRole('button', { name: 'Save look' }).click();
  await expect(page.getByRole('status')).toContainText('Look saved');

  // Phone leaderboard and TV pick up the theme, title and sponsors.
  await page.goto('/board');
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'frontier');
  await expect(page.locator('.band .mark')).toContainText("Slayin' Clays");
  await page.goto('/tv');
  await expect(page.locator('.tv-head')).toContainText("Slayin' Clays");
  await expect(page.locator('.tv-head .scene')).toBeVisible();
  await expect(page.locator('.tv-spons')).toContainText('Scoring sponsor');

  // A different theme drops the sky scene; no sponsors hides the rail.
  await page.goto('/admin/demo-event/look');
  await page.locator('.theme-card', { hasText: 'Varsity' }).click();
  await page.getByLabel(/Sponsor names/).fill('');
  await page.getByRole('button', { name: 'Save look' }).click();
  await expect(page.getByRole('status')).toContainText('Look saved');
  await page.goto('/tv');
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'varsity');
  await expect(page.locator('.tv-head.plain')).toBeVisible();
  await expect(page.locator('.tv-spons')).toHaveCount(0);
});

test('a custom accent colour beats the theme colour', async ({ page }) => {
  await page.goto('/admin/demo-event/look');
  await page.locator('.theme-card', { hasText: 'Varsity' }).click();
  await page.getByLabel('Use our own accent colour').check();
  await page.getByLabel('Accent colour', { exact: true }).fill('#f2b81b');
  const clay = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--clay').trim());
  await expect.poll(clay).toBe('#f2b81b');
  // Light accent → dark text on buttons.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--on-clay').trim())).toBe('#16202a');
});
