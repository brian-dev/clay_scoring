import { expect, test } from '@playwright/test';

test('public leaderboard shows standings, divisions and teams', async ({ page }) => {
  await page.goto('/board');
  await expect(page.locator('.lrow').first()).toBeVisible();
  // Every shooter, minors included, shows by first and last name.
  await expect(page.getByText('Kaden Whitfield').first()).toBeVisible();
  await page.getByRole('button', { name: 'divisions' }).click();
  await expect(page.getByRole('button', { name: 'Junior Female' })).toBeVisible();
  await page.getByRole('button', { name: 'teams' }).click();
  await expect(page.getByText('Sponsor Team A')).toBeVisible();
});

test('squad card QR opens a personal scorecard', async ({ page }) => {
  await page.goto('/me/squad-4');
  await expect(page.locator('.ticket')).toBeVisible();
  await expect(page.locator('.strow')).toHaveCount(10);
});

test('clubhouse TV view renders all panels', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tv');
  await expect(page.locator('.tvr')).toHaveCount(10);
  await expect(page.locator('.dc')).toHaveCount(6);
  await expect(page.locator('.tv-spons')).toContainText('Thank you to our sponsors');
});

test('TV rotates the right-hand panels so nothing needs scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  // The demo shoot runs on the clock in 150-second cycles, and adds Lewis Class panels near its end.
  // Start 30 seconds into a cycle so the panels are the same on every run.
  await page.clock.install({ time: Math.floor(Date.now() / 150_000) * 150_000 + 30_000 });
  await page.goto('/tv?tvSeconds=3');
  const panel = page.locator('.tv-carousel');
  await expect(panel.locator('h4')).toHaveText('Division leaders');
  await expect(page.locator('.tv-dots span')).toHaveCount(2); // divisions, team awards
  await expect(panel.locator('h4')).toHaveText('Team awards', { timeout: 6_000 });
  await expect(panel.locator('.tm').first()).toBeVisible();
  await expect(panel.locator('h4')).toHaveText('Division leaders', { timeout: 6_000 });
  // The whole TV fits the screen: no scrolling.
  const fits = await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1);
  expect(fits).toBe(true);
});

test('TV board animates movement: arrows, ticker and score count-up', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tv?demoInterval=1000&demoSpeed=30');
  await expect(page.locator('.tvr')).toHaveCount(10);
  // After a couple of simulated updates, someone climbs and the ticker reports it.
  await expect(page.locator('.tvr .delta').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.tv-ticker .tlab')).toHaveText('On the move', { timeout: 10_000 });
  await expect(page.locator('.tv-ticker .item').first()).toBeVisible();
});

test('TV board respects reduced motion', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  await page.goto('/tv');
  await expect(page.locator('.tvr')).toHaveCount(10);
  await expect(page.locator('.tv-head .scene .flying')).toBeHidden();
  const anim = await page.locator('.tv-ticker .belt').evaluate((el) => getComputedStyle(el).animationName);
  expect(anim).toBe('none');
  await ctx.close();
});

test('dark mode follows the device and can be pinned from the header', async ({ browser }) => {
  const ctx = await browser.newContext({ colorScheme: 'dark' });
  const page = await ctx.newPage();
  await page.goto('/board');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  const toggle = page.locator('.theme-toggle');
  await expect(toggle).toHaveText('Auto');
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await bg()).toBe('rgb(15, 20, 24)'); // Birdline theme, dark

  await toggle.click(); // Auto → Dark (pinned)
  await expect(toggle).toHaveText('Dark');
  await toggle.click(); // Dark → Light
  await expect(toggle).toHaveText('Light');
  await expect(html).toHaveAttribute('data-theme', 'light');
  expect(await bg()).toBe('rgb(243, 243, 241)'); // Birdline theme, light

  // Remembered on this device, and applied before the page draws.
  await page.goto('/score');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.theme-toggle')).toHaveText('Light');
  await ctx.close();
});

test('each event has its own board, TV and squad-card addresses', async ({ page }) => {
  await page.goto('/e/cedar-creek-classic/board');
  await expect(page.locator('.band .mark')).toContainText('Cedar Creek Classic');
  await expect(page.locator('.lrow').first()).toBeVisible();
  // The squad-card link keeps the event in the address, and "Full leaderboard" comes back to it.
  await page.goto('/e/cedar-creek-classic/me/squad-1');
  await expect(page.locator('.band .sub')).toContainText('Squad 1');
  await page.getByRole('link', { name: 'Full leaderboard' }).click();
  await expect(page).toHaveURL(/\/e\/cedar-creek-classic\/board$/);
  await page.goto('/e/cedar-creek-classic/tv');
  await expect(page.locator('.tv-head')).toContainText('Cedar Creek Classic');
});

test('front page: follow an event by its address, or pick a role', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Every bird, scored right.' })).toBeVisible();
  await page.getByLabel('Event address').fill('not valid!');
  await page.getByRole('button', { name: 'Open leaderboard' }).click();
  await expect(page.getByRole('alert')).toContainText('squad card');
  await page.getByLabel('Event address').fill('https://app.birdlinescoring.com/e/cedar-creek-classic/board');
  await page.getByRole('button', { name: 'Open leaderboard' }).click();
  await expect(page).toHaveURL(/\/e\/cedar-creek-classic\/board$/);
  await page.goto('/');
  await page.getByRole('link', { name: /Score a station/ }).click();
  await expect(page).toHaveURL(/\/score$/);
});
