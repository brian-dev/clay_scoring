import { expect, test } from '@playwright/test';

test('the menu opens the app pages from any header and marks where you are', async ({ page }) => {
  await page.goto('/board');
  const menu = page.getByRole('navigation', { name: 'Main' });
  const button = menu.getByRole('button', { name: 'Menu' });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('link', { name: /Leaderboard/ })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: /Clubhouse TV/ })).toBeVisible();
  await expect(menu.getByRole('link', { name: /Referee/ })).toBeVisible();

  // Escape closes it and puts focus back on the button.
  await page.keyboard.press('Escape');
  await expect(menu.getByRole('link', { name: /Score a station/ })).toBeHidden();
  await expect(button).toBeFocused();

  await button.click();
  await menu.getByRole('link', { name: /Organizer console/ }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Organizer console/ })).toBeHidden();

  // The front page has it too.
  await page.goto('/');
  const homeMenu = page.getByRole('navigation', { name: 'Main' });
  await homeMenu.getByRole('button', { name: 'Menu' }).click();
  await homeMenu.getByRole('link', { name: /Team practices/ }).click();
  await expect(page).toHaveURL(/\/coach/);
});

test('a save message shows on screen even after scrolling down to the button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto('/admin/demo-event/stations');
  const newRow = page.locator('tbody tr').last();
  await newRow.getByLabel('Station name').fill('Long crosser');
  await newRow.getByLabel('Targets').fill('12');
  await newRow.getByRole('button', { name: 'Add' }).scrollIntoViewIfNeeded();
  await newRow.getByRole('button', { name: 'Add' }).click();
  const msg = page.getByTestId('toast').filter({ hasText: 'Station 6 added.' });
  await expect(msg).toBeInViewport();
  // Success messages close on their own.
  await expect(msg).toBeHidden({ timeout: 8000 });
});

test('an error message stays until it is closed', async ({ page }) => {
  await page.goto('/score');
  await page.getByLabel('Event code').fill('DEMO');
  await page.getByLabel('PIN').fill('0000');
  await page.getByLabel('Your name').fill('Pat');
  await page.getByRole('button', { name: 'Join' }).click();
  const msg = page.getByTestId('toast').filter({ hasText: 'Invalid event code or PIN.' });
  await expect(msg).toBeInViewport();
  await page.waitForTimeout(5000);
  await expect(msg).toBeVisible();
  await msg.getByRole('button', { name: 'Close message' }).click();
  await expect(msg).toBeHidden();
});
