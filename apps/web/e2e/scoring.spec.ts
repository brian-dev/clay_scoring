import { expect, test, type Page } from '@playwright/test';

async function join(page: Page) {
  await page.goto('/score');
  await page.getByLabel('Event code').fill('demo');
  await page.getByLabel('PIN').fill('1234');
  await page.getByLabel('Your name').fill('Pat');
  await page.getByRole('button', { name: 'Join' }).click();
}

async function typeCode(page: Page, code: string) {
  await page.getByLabel('Or type the code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
}

test('wrong PIN is refused with a clear message', async ({ page }) => {
  await page.goto('/score');
  await page.getByLabel('Event code').fill('DEMO');
  await page.getByLabel('PIN').fill('0000');
  await page.getByLabel('Your name').fill('Pat');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByRole('alert')).toContainText('Invalid event code or PIN.');
});

test('a volunteer scores a squad at a station and the squad confirms', async ({ page }) => {
  await join(page);
  await expect(page.getByRole('heading', { name: 'Scan your station sign' })).toBeVisible();
  await typeCode(page, 'station-3');
  await expect(page.getByText('Scoring station 3 · Rabbit.')).toBeVisible();

  await typeCode(page, 'squad-3'); // Emma Ruiz (minor) and Gus Holloway, 8 targets each
  await expect(page.locator('.shooter-name')).toHaveText('Emma Ruiz');
  await expect(page.getByText('Report pair 1 · targets 1 and 2')).toBeVisible();

  // Pairs take one tap: hit both, 1st only, 2nd only, missed both.
  const both = page.getByRole('button', { name: 'Hit both' });
  const first = page.getByRole('button', { name: '1st only' });
  // Emma: 7 of 8
  for (let i = 0; i < 3; i++) await both.click();
  await first.click();
  await expect(page.locator('.shooter-name')).toHaveText('Gus Holloway');

  // Gus: mis-tap a pair, undo it, re-score it, then finish with everything broken = 8 of 8
  await page.getByRole('button', { name: 'Missed both' }).click();
  await page.getByRole('button', { name: /Undo last tap/ }).click();
  await expect(page.getByText('Report pair 1 · targets 1 and 2')).toBeVisible();
  for (let i = 0; i < 4; i++) await both.click();

  await expect(page.getByText('All targets scored')).toBeVisible();
  // After everything is scored, one target can still be fixed on its own: Gus 7 of 8.
  await page.getByRole('button', { name: 'Gus Holloway target 2: hit' }).click();
  await page.getByRole('button', { name: 'MISS', exact: true }).click();
  await expect(page.getByText('All targets scored')).toBeVisible();
  await page.getByRole('button', { name: 'Show totals to the squad' }).click();
  const rows = page.locator('.totals .row');
  await expect(rows.nth(0)).toContainText('Emma Ruiz');
  await expect(rows.nth(0)).toContainText('7');
  await expect(rows.nth(1)).toContainText('Gus Holloway');
  await expect(rows.nth(1)).toContainText('7');

  await page.getByRole('button', { name: 'Squad confirms' }).click();
  await expect(page.getByText('Squad 3 confirmed. Ready for the next squad.')).toBeVisible();
  await expect(page.locator('.sync')).toHaveText('All sent', { timeout: 10_000 });
});

test('scores tapped with no signal stay on the phone and send when it returns', async ({ page }) => {
  await join(page);
  await typeCode(page, 'station-1');
  await typeCode(page, 'squad-practice');
  await page.evaluate(() => ((window as unknown as { __demoOffline: boolean }).__demoOffline = true));
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Hit both' }).click();
  await expect(page.locator('.sync')).toContainText('to send');
  await page.evaluate(() => {
    (window as unknown as { __demoOffline: boolean }).__demoOffline = false;
    window.dispatchEvent(new Event('online'));
  });
  await expect(page.locator('.sync')).toHaveText('All sent', { timeout: 10_000 });
});

test('progress survives a page reload mid-station', async ({ page }) => {
  await join(page);
  await typeCode(page, 'station-2');
  await typeCode(page, 'squad-1');
  await page.getByRole('button', { name: 'Hit both' }).click();
  await page.getByRole('button', { name: '2nd only' }).click();
  await page.reload();
  await typeCode(page, 'squad-1');
  await expect(page.getByText('Report pair 3 · targets 5 and 6')).toBeVisible();
  await expect(page.locator('.tally').first()).toHaveText('3');
});

test('event set to two shooters alternating: the scorer follows the pair turn by turn', async ({ page }) => {
  // Organizer picks the turn order when setting up the event.
  await page.goto('/admin/demo-event/event');
  await page.getByLabel('Two shooters alternate').check();
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByText('Event saved.')).toBeVisible();

  await join(page);
  await typeCode(page, 'station-1'); // 4 report pairs
  await typeCode(page, 'squad-3'); // Emma Ruiz and Gus Holloway shoot as a pair

  const both = page.getByRole('button', { name: 'Hit both' });
  const who = page.locator('.shooter-name');
  const what = page.locator('.target-label');

  await expect(page.locator('.score-head .lab')).toHaveText('Pair 1 of 1');
  await expect(who).toHaveText('Emma Ruiz');
  await expect(what).toHaveText('Report pair 1 · targets 1 and 2');
  await expect(page.locator('.up-next')).toHaveText('Next turn: Gus Holloway');

  // Each shooter takes one pair, then hands off: Emma, Gus, Emma, Gus...
  for (let pair = 1; pair <= 4; pair++) {
    await expect(who).toHaveText('Emma Ruiz');
    await expect(what).toHaveText(`Report pair ${pair} · targets ${pair * 2 - 1} and ${pair * 2}`);
    await (pair === 2 ? page.getByRole('button', { name: '1st only' }) : both).click(); // Emma drops one target in pair 2
    await expect(who).toHaveText('Gus Holloway');
    await expect(what).toHaveText(`Report pair ${pair} · targets ${pair * 2 - 1} and ${pair * 2}`);
    await both.click();
  }

  await expect(page.getByText('All targets scored')).toBeVisible();
  // The dots still read per shooter, target by target.
  await expect(page.getByRole('button', { name: 'Emma Ruiz target 4: miss' })).toBeVisible();
  await page.getByRole('button', { name: 'Show totals to the squad' }).click();
  const rows = page.locator('.totals .row');
  await expect(rows.nth(0)).toContainText('Emma Ruiz');
  await expect(rows.nth(0)).toContainText('7');
  await expect(rows.nth(1)).toContainText('Gus Holloway');
  await expect(rows.nth(1)).toContainText('8');
  await page.getByRole('button', { name: 'Squad confirms' }).click();
  await expect(page.locator('.sync')).toHaveText('All sent', { timeout: 10_000 });
});

test('switching to alternating while volunteers are already at their stations takes effect on the next squad', async ({ page }) => {
  await join(page);
  await typeCode(page, 'station-1'); // volunteer set up at the station first

  await page.goto('/admin/demo-event/event');
  await page.getByLabel('Two shooters alternate').check();
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByText('Event saved.')).toBeVisible();

  await page.goto('/score'); // same phone, still at station 1, no rescan
  await typeCode(page, 'squad-3');
  await expect(page.locator('.score-head .lab')).toHaveText('Pair 1 of 1');
  await page.getByRole('button', { name: 'Hit both' }).click();
  await expect(page.locator('.shooter-name')).toHaveText('Gus Holloway');
  await expect(page.locator('.target-label')).toHaveText('Report pair 1 · targets 1 and 2');
});

test('organizer clears the scores after a practice run; the same squad can be scored again and stale taps are refused', async ({ page }) => {
  // Practice run: squad 3 scored and confirmed at station 3.
  await join(page);
  await typeCode(page, 'station-3');
  await typeCode(page, 'squad-3');
  const hit = page.getByRole('button', { name: 'Hit both' });
  for (let i = 0; i < 8; i++) await hit.click();
  await page.getByRole('button', { name: 'Show totals to the squad' }).click();
  await page.getByRole('button', { name: 'Squad confirms' }).click();
  await expect(page.locator('.sync')).toHaveText('All sent', { timeout: 10_000 });

  // A phone loses signal mid-squad and still has taps queued when the scores are cleared.
  await typeCode(page, 'squad-1');
  await page.evaluate(() => ((window as unknown as { __demoOffline: boolean }).__demoOffline = true));
  await hit.click();
  await expect(page.locator('.sync')).toContainText('to send');

  await page.goto('/admin/demo-event/event');
  const clear = page.getByRole('button', { name: 'Clear all scores' });
  await expect(clear).toBeDisabled();
  await page.getByLabel(/Type the event code/).fill('demo');
  page.once('dialog', (d) => void d.accept());
  await clear.click();
  await expect(page.getByText(/Scores cleared: 16 score records, 1 station confirmation and 0 disputes removed/)).toBeVisible();

  // Back on the phone: the old queued tap is quietly dropped (it is practice data), not recorded or flagged...
  await page.goto('/score');
  await expect(page.locator('.sync')).toHaveText('All sent', { timeout: 10_000 });
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('cs.demo.scoring') ?? '{"taps":[]}').taps.length);
  expect(stored).toBe(0);
  // ...and squad 3 can be scored again from the start, with no "already confirmed" warning.
  await typeCode(page, 'squad-3');
  await expect(page.getByText(/already confirmed/)).toHaveCount(0);
  await expect(page.locator('.shooter-name')).toHaveText('Emma Ruiz');
  await expect(page.getByText('Report pair 1 · targets 1 and 2')).toBeVisible();
  await hit.click();
  await expect(page.locator('.sync')).toHaveText('All sent', { timeout: 10_000 });
});
