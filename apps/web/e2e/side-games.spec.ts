import { expect, test, type Page } from '@playwright/test';

// Side games on the demo event (Cedar Creek Classic) and at a demo practice.
const toast = (page: Page) => page.getByRole('status').last();
const who = (page: Page, mode: string) => page.locator('.seg label', { hasText: mode }).first().click();

async function addGame(page: Page, preset: string, name?: string) {
  await page.getByRole('button', { name: '+ Add a side game' }).click();
  const form = page.getByRole('form', { name: 'Add a side game' });
  await form.getByLabel('Game').selectOption({ label: preset });
  if (name) await form.getByLabel('Name').fill(name);
  await form.getByRole('button', { name: 'Add game' }).click();
  await expect(toast(page)).toContainText(`${name ?? preset} added.`);
}

test.describe('organizer and volunteer', () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

  test('flurry: best try counts, groups and walk-ups, money for organizers only, public board', async ({ page }) => {
    await page.goto('/admin/demo-event/side');
    await expect(page.getByText('No side games yet.')).toBeVisible();
    await addGame(page, 'Flurry');

    const form = page.getByRole('form', { name: 'Record a try' });
    await form.getByLabel('Which shooter').selectOption({ label: 'Ray Delgado' });
    await form.getByLabel('Broken of 25').fill('18');
    await form.getByLabel('Paid (optional)').fill('5');
    await form.getByRole('button', { name: 'Save try' }).click();
    await expect(toast(page)).toContainText('Ray Delgado: 18/25 saved.');

    // A re-entry: only the best try counts.
    await who(page, 'Already playing');
    await form.getByLabel('Which player').selectOption({ label: 'Ray Delgado' });
    for (let i = 0; i < 21; i++) await form.getByRole('button', { name: 'One more break' }).click();
    await form.getByRole('button', { name: 'Save try' }).click();
    await expect(toast(page)).toContainText('Ray Delgado: 21/25 saved.');

    await who(page, 'Walk-up');
    await form.getByLabel('First name').fill('Uncle');
    await form.getByLabel('Last name').fill('Bob');
    await form.getByLabel('Broken of 25').fill('3');
    await form.getByRole('button', { name: 'Save try' }).click();
    await expect(toast(page)).toContainText('Uncle Bob: 3/25 saved.');

    await who(page, 'Group');
    await form.getByLabel('Group name').fill('Booster Moms');
    await form.getByLabel("Who's in it (optional)").fill('Ann, Beth');
    await form.getByLabel('Broken of 25').fill('23');
    await form.getByLabel('Paid (optional)').fill('10');
    await form.getByLabel('How').selectOption('card');
    await form.getByRole('button', { name: 'Save try' }).click();
    await expect(toast(page)).toContainText('Booster Moms: 23/25 saved.');

    const results = page.getByRole('table', { name: 'Flurry results' });
    await expect(results.locator('tbody tr')).toHaveCount(3);
    await expect(results.locator('tbody tr').nth(0)).toContainText('1stBooster Moms · Ann, Beth23/25');
    await expect(results.locator('tbody tr').nth(1)).toContainText('2ndRay Delgado21/25');
    await expect(results.locator('tbody tr').nth(1)).toContainText('2$5'); // 2 tries, $5
    const money = page.getByRole('region', { name: 'Money and tries' });
    await expect(money).toContainText('$15 taken (Cash $5, Card $10) · 4 tries · 3 players');

    // Public board: results only.
    await page.goto('/board');
    await page.getByRole('button', { name: 'Side games' }).click();
    const board = page.getByLabel('Flurry results');
    await expect(board).toContainText('Booster Moms');
    await expect(board.locator('.lrow').first()).toContainText('23/25');
    await expect(page.locator('main')).not.toContainText('$');
    await expect(page.locator('main')).not.toContainText('tries');
  });

  test('a volunteer runs knockout rounds and long bird; the board shows rounds won', async ({ page }) => {
    await page.goto('/admin/demo-event/side');
    await addGame(page, 'Knockout');
    await addGame(page, 'Long Bird');

    await page.goto('/score');
    await page.getByLabel('Event code').fill('demo');
    await page.getByLabel('PIN').fill('1234');
    await page.getByLabel('Your name').fill('Pat');
    await page.getByRole('button', { name: 'Join' }).click();
    await page.getByRole('link', { name: 'Running a side game? Open side games' }).click();
    await expect(page).toHaveURL(/\/score\/side$/);
    await expect(page.getByRole('button', { name: '+ Add a side game' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Knockout', exact: true }).click();
    const players = page.getByRole('form', { name: 'Add a player' });
    for (const name of ['Ray Delgado', 'Nora Ortiz']) {
      await players.getByLabel('Which shooter').selectOption({ label: name });
      await players.getByRole('button', { name: 'Add player' }).click();
      await expect(toast(page)).toContainText(`${name} is in.`);
    }
    await who(page, 'Walk-up');
    await players.getByLabel('First name').fill('Visiting');
    await players.getByLabel('Last name').fill('Dad');
    await players.getByRole('button', { name: 'Add player' }).click();
    await expect(toast(page)).toContainText('Visiting Dad is in.');

    await page.getByRole('button', { name: 'Start round 1' }).click();
    await expect(toast(page)).toContainText('Round 1 started with 3 players.');
    await page.getByRole('button', { name: 'Out: Visiting Dad' }).click();
    await expect(toast(page)).toContainText('Visiting Dad is out.');
    await page.getByRole('button', { name: 'Undo last' }).click();
    await expect(page.getByRole('button', { name: 'Out: Visiting Dad' })).toBeVisible();
    await page.getByRole('button', { name: 'Out: Visiting Dad' }).click();
    await page.getByRole('button', { name: 'Out: Nora Ortiz' }).click();
    await expect(toast(page)).toContainText('Nora Ortiz is out. Round 1 is over.');
    await expect(page.getByLabel('Round 1 result')).toContainText('1st Ray Delgado · 2nd Nora Ortiz · 3rd Visiting Dad');
    await expect(page.getByRole('table', { name: 'Knockout rounds won' }).locator('tbody tr').first()).toContainText('Ray Delgado11');
    await expect(page.getByRole('region', { name: 'Money and tries' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Long Bird', exact: true }).click();
    const lb = page.getByRole('form', { name: 'Record a try' });
    await lb.getByLabel('Which shooter').selectOption({ label: 'Emma Ruiz' });
    await lb.getByLabel('Distance of the break (yards)').fill('62');
    await lb.getByRole('button', { name: 'Save try' }).click();
    await expect(toast(page)).toContainText('Emma Ruiz: 62 yd saved.');
    await lb.getByLabel('Which shooter').selectOption({ label: 'Gus Holloway' });
    await who(page, 'Lost');
    await lb.getByRole('button', { name: 'Save try' }).click();
    await expect(toast(page)).toContainText('Gus Holloway: lost saved.');
    await expect(page.getByRole('table', { name: 'Long Bird results' }).locator('tbody tr')).toHaveCount(1);
    await expect(page.getByText('Not shown: Gus Holloway (no break yet).')).toBeVisible();

    await page.goto('/board');
    await page.getByRole('button', { name: 'Side games' }).click();
    await expect(page.getByLabel('Knockout rounds won').locator('.lrow').first()).toContainText('Ray Delgado');
    await page.getByRole('button', { name: 'Long Bird' }).click();
    await expect(page.getByLabel('Long Bird results')).toContainText('62 yd');
  });
});

test('coach runs chips at practice and sees rounds won', async ({ page }) => {
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Everyone' }).click();
  await page.getByRole('button', { name: /Start practice with/ }).click();
  await expect(page.getByText('Group 1', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '+ Add a side game' }).click();
  const form = page.getByRole('form', { name: 'Add a side game' });
  await form.getByLabel('Game').selectOption({ label: 'Chips' });
  await form.getByRole('button', { name: 'Add game' }).click();
  await expect(toast(page)).toContainText('Chips added.');

  const players = page.getByRole('form', { name: 'Add a player' });
  const names: string[] = [];
  for (const i of [1, 2]) {
    await players.getByLabel('Which shooter').selectOption({ index: i });
    names.push((await players.getByLabel('Which shooter').locator('option:checked').textContent()) ?? '');
    await players.getByRole('button', { name: 'Add player' }).click();
    await expect(toast(page)).toContainText(`${names[i - 1]} is in.`);
  }
  await page.getByRole('button', { name: 'Start round 1' }).click();
  await page.getByRole('button', { name: `Out: ${names[1]}` }).click();
  await expect(toast(page)).toContainText('Round 1 is over.');

  const wins = page.getByRole('region', { name: 'Side game wins' });
  await expect(wins.getByRole('table', { name: 'Rounds won this practice' }).locator('tbody tr').first()).toContainText(`${names[0]}11`);
  await wins.getByRole('button', { name: 'Season' }).click();
  await expect(wins.getByRole('table', { name: 'Rounds won this season' })).toContainText(names[1]!);
});
