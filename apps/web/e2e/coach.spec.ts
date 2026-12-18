import { expect, test } from '@playwright/test';

// Coach practice tracker in demo mode, on a phone.
test('coach starts a practice, adds trap and sporting rounds, and scores trap down the line with a miss tag', async ({ page }) => {
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Everyone' }).click();
  await page.getByRole('button', { name: 'Start practice with 8' }).click();

  // 8 shooters in groups of 5.
  await expect(page.getByText('Group 2', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '+ Add a round' }).click();
  await page.getByRole('button', { name: 'Add Trap singles round' }).click();
  await expect(page.getByRole('status')).toContainText('Trap singles round added.');

  // Sporting stations are editable: 100 targets by default, a half course here, with one station dropped.
  await page.getByRole('button', { name: '+ Add a round' }).click();
  await page.getByLabel('Game').selectOption('sporting');
  await expect(page.getByText(/100 targets per shooter/)).toBeVisible();
  await page.getByLabel('Stations on the course').selectOption('12');
  await expect(page.getByText(/100 targets per shooter/)).toBeVisible();
  await page.getByLabel('Course size').selectOption('50');
  await expect(page.getByText(/50 targets per shooter/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove', exact: true }).first().click();
  await expect(page.getByText(/40 targets per shooter/)).toBeVisible();
  // A station added to a sporting course is pairs too: four of them.
  await page.getByRole('button', { name: '+ Add station' }).click();
  await expect(page.getByText(/48 targets per shooter/)).toBeVisible();
  await page.getByRole('button', { name: 'Add Sporting clays round' }).click();
  await expect(page.getByText('Round 2 · Sporting clays')).toBeVisible();

  // Score group 2's trap round: shooters take turns, one target each.
  await page.getByRole('link', { name: 'Score' }).nth(1).click();
  await expect(page.getByText('Post 1 · Shot 1')).toBeVisible();
  const first = await page.locator('.shooter-name').textContent();
  await page.getByRole('button', { name: 'HIT' }).click();
  await expect(page.locator('.shooter-name')).not.toHaveText(first ?? '');
  await expect(page.getByText('Post 2 · Shot 1')).toBeVisible();
  await page.getByRole('button', { name: 'MISS' }).click();

  // Optional miss tag for the target just missed.
  await page.getByRole('button', { name: 'Behind', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Behind', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // A gun problem is logged without moving on.
  const before = await page.locator('.target-label').textContent();
  await page.getByRole('button', { name: /Gun or ammo problem/ }).click();
  await expect(page.getByRole('button', { name: /1 logged/ })).toBeVisible();
  await expect(page.locator('.target-label')).toHaveText(before ?? '');

  await expect(page.getByText('All sent')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the practice' }).click();
  await expect(page.getByText('2 of 75 targets scored')).toBeVisible();
});

test('coach keeps the roster with parent emails', async ({ page }) => {
  await page.goto('/coach/roster');
  const row = page.getByRole('row').last();
  await row.getByLabel('First name').fill('Tessa');
  await row.getByLabel('Last name').fill('Quinn');
  await row.getByLabel('Parent emails').fill('not-an-email');
  await row.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('alert')).toContainText('"not-an-email" is not an email address.');
  await row.getByLabel('Parent emails').fill('quinn.family@example.com');
  await row.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('status')).toContainText('Tessa saved.');
  await expect(page.getByLabel('Parent emails').and(page.locator('[value="quinn.family@example.com"]'))).toBeVisible();
});

test('coach removes a group from a practice', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Everyone' }).click();
  await page.getByRole('button', { name: 'Start practice with 8' }).click();
  await expect(page.getByText('Group 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove group 2' }).click();
  await expect(page.getByRole('status')).toContainText('Group 2 removed.');
  await expect(page.getByText('Group 2', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Group 1', { exact: true })).toBeVisible();
});

test('doubles trap in a practice: one tap per pair, and each miss can be tagged', async ({ page }) => {
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Everyone' }).click();
  await page.getByRole('button', { name: 'Start practice with 8' }).click();
  await page.getByRole('button', { name: '+ Add a round' }).click();
  await page.getByLabel('Game').selectOption('trap_doubles');
  await page.getByRole('button', { name: 'Add Trap doubles round' }).click();
  await page.getByRole('link', { name: 'Score' }).first().click();
  await expect(page.locator('.target-label')).toHaveText('Post 1 · Pair 1 · both targets');
  const first = (await page.locator('.shooter-name').textContent())!;
  await page.getByRole('button', { name: 'Missed both' }).click();
  await expect(page.locator('.shooter-name')).not.toHaveText(first);
  const tags = page.getByRole('group', { name: new RegExp(`Why did ${first} miss`) });
  await expect(tags).toHaveCount(2);
  await tags.first().getByRole('button', { name: 'Behind' }).click();
  await tags.last().getByRole('button', { name: 'Over' }).click();
  await expect(tags.first().getByRole('button', { name: 'Behind' })).toHaveAttribute('aria-pressed', 'true');
  await expect(tags.last().getByRole('button', { name: 'Over' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '1st only' }).click();
  await expect(tags).toHaveCount(0);
  await expect(page.getByRole('group', { name: /Why did/ })).toHaveCount(1);
  await expect(page.getByText('All sent')).toBeVisible({ timeout: 10_000 });
});
