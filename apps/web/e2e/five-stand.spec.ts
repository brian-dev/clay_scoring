import { expect, test, type Page } from '@playwright/test';

// 5-Stand with one scorer, scoring with no signal, and moving between stations (demo mode).

const offline = (page: Page, on: boolean) =>
  page.evaluate((v) => {
    (window as unknown as { __demoOffline: boolean }).__demoOffline = v;
    if (!v) window.dispatchEvent(new Event('online'));
  }, on);

async function addFiveStand(page: Page) {
  await page.goto('/admin/demo-event/stations');
  await page.getByRole('button', { name: '+ Add a game' }).click();
  await page.getByRole('combobox', { name: /^Game/ }).selectOption('five_stand');
  await page.getByRole('button', { name: 'Add 5-Stand' }).click();
  await expect(page.getByRole('status')).toContainText('5-Stand added with 5 stations.');
}
async function join(page: Page, pin = '1234') {
  await page.goto('/score');
  await page.getByLabel('Event code').fill('DEMO');
  await page.getByLabel('PIN').fill(pin);
  await page.getByLabel('Your name').fill('Pat');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Scan your station sign' })).toBeVisible();
}
const typeCode = async (page: Page, code: string) => {
  await page.getByLabel('Or type the code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
};
/** Scores every turn until the line moves or the round ends: singles hit, pairs first only. */
async function rotation(page: Page) {
  const turn = page.getByRole('region', { name: 'Score this turn' });
  while (await turn.isVisible()) {
    const hit = turn.getByRole('button', { name: 'HIT', exact: true });
    if (await hit.isVisible()) await hit.click();
    else await turn.getByRole('button', { name: '1st only' }).click();
  }
}

test('one scorer runs a whole 5-Stand round, with no signal', async ({ page }) => {
  await addFiveStand(page);
  await join(page);
  await expect(page.getByText(/Ready for no signal: 4 squads and 10 stations/)).toBeVisible();
  await offline(page, true);
  await page.getByRole('button', { name: 'Run 5-Stand' }).click();

  // A squad of four, plus someone from another squad.
  await page.getByRole('button', { name: 'Squad 1', exact: true }).click();
  await page.getByLabel('Or find a shooter').fill('ruiz');
  await page.getByRole('button', { name: /Emma Ruiz/ }).click();
  const slots = page.getByRole('list', { name: 'The line' }).getByRole('listitem');
  await expect(slots.nth(4)).toContainText('Emma Ruiz');
  await page.getByRole('button', { name: 'Start the round' }).click();

  // Down the line: everyone's single first.
  const turn = page.getByRole('region', { name: 'Score this turn' });
  await expect(turn).toContainText('Stand 1 · Single');
  await expect(turn.locator('.shooter-name')).toHaveText('Ray Delgado');
  await turn.getByRole('button', { name: 'MISS', exact: true }).click();
  await expect(turn).toContainText('Stand 2 · Single');
  await expect(turn.locator('.shooter-name')).toHaveText('Kaden Whitfield');
  await page.getByRole('button', { name: '↶ Undo last' }).click();
  await expect(turn.locator('.shooter-name')).toHaveText('Ray Delgado');

  await rotation(page);
  await expect(page.getByRole('heading', { name: 'Everyone move one stand to the right' })).toBeVisible();
  const moved = page.getByRole('list', { name: 'New stands' }).getByRole('listitem');
  await expect(moved.first()).toContainText('Emma Ruiz'); // stand 5 walks back to stand 1
  await expect(moved.nth(1)).toContainText('Ray Delgado');

  // The phone is restarted in the middle of the round.
  await page.reload();
  await offline(page, true);
  await page.getByRole('button', { name: 'Everyone’s set' }).click();
  for (let r = 2; r <= 5; r++) {
    await expect(turn).toContainText(`Rotation ${r} of 5`);
    await expect(turn.locator('.shooter-name')).toHaveText('Ray Delgado'); // the leader shoots first every time
    await rotation(page);
    if (r < 5) await page.getByRole('button', { name: 'Everyone’s set' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Check the totals' })).toBeVisible();
  await expect(page.locator('.totals .row').first()).toContainText('15');

  // Fix one target, then confirm.
  await page.getByRole('button', { name: 'Back to fix a target' }).click();
  await page.getByRole('button', { name: 'Ray Delgado, stand 1, target 1: hit' }).click();
  await page.getByRole('button', { name: 'Back to the totals' }).click();
  await expect(page.locator('.totals .row').first()).toContainText('14');
  await page.getByRole('button', { name: 'Confirm the round' }).click();
  await expect(page.getByRole('status')).toContainText('Round confirmed.');
  await expect(page.locator('.sync')).toContainText('to send');

  // Signal again: it all goes out, and the round is on the list.
  await offline(page, false);
  await expect(page.locator('.sync')).toHaveText('All sent', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: /Round 1/ })).toContainText('Ray Delgado 14');
  await expect(page.getByRole('button', { name: /Round 1/ })).not.toContainText('still going');
  // One round each: they can't be put on the line again.
  await page.getByRole('button', { name: /Squad 1/ }).click();
  await expect(page.getByRole('alert')).toContainText('Squad 1 has already shot this.');
  await page.reload();
  await expect(page.getByRole('button', { name: /Round 1/ })).toContainText('Ray Delgado 14');
});

test('someone leaves the line, and the round can still finish', async ({ page }) => {
  await addFiveStand(page);
  await join(page);
  await page.getByRole('button', { name: 'Run 5-Stand' }).click();
  await page.getByRole('button', { name: 'Squad 3', exact: true }).click(); // Emma and Gus
  await page.getByRole('radio', { name: /One shooter at a time/ }).check();
  await page.getByRole('button', { name: 'Start the round' }).click();
  const turn = page.getByRole('region', { name: 'Score this turn' });
  await turn.getByRole('button', { name: 'HIT', exact: true }).click();
  await expect(turn).toContainText('Stand 1 · Pair 1'); // same shooter keeps going
  await expect(turn.locator('.shooter-name')).toHaveText('Emma Ruiz');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Emma Ruiz is leaving the line' }).click();
  await expect(turn.locator('.shooter-name')).toHaveText('Gus Holloway');
  for (let r = 1; r <= 5; r++) {
    await rotation(page);
    if (r < 5) await page.getByRole('button', { name: 'Everyone’s set' }).click();
  }
  await expect(page.locator('.totals')).toContainText('left early');
  await page.getByRole('button', { name: 'Confirm the round' }).click();
  await expect(page.getByRole('status')).toContainText('Round confirmed.');
});

test('a referee corrects a confirmed round; a scorer can only look', async ({ page }) => {
  await addFiveStand(page);
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('cs.demo.admin')!);
    const g = s.games.find((x: { gameType: string }) => x.gameType === 'five_stand');
    const marks = Object.fromEntries(s.stations.filter((x: { gameId: string }) => x.gameId === g.id).map((x: { id: string }) => [x.id, 'HHHHM']));
    localStorage.setItem('cs.demo.lines', JSON.stringify([{ id: 'r1', course_id: g.id, rev: 1, status: 'final', order: 'turns', started_at: '2027-04-10T15:00:00Z', scorer: 'Pat', shooters: [{ id: 'd110', stand: 1, marks }] }]));
  });
  await join(page);
  await page.getByRole('button', { name: 'Run 5-Stand' }).click();
  await page.getByRole('button', { name: /Round 1/ }).click();
  await expect(page.getByRole('button', { name: 'Remove this round' })).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem('cs.session'));

  await page.evaluate(() => localStorage.removeItem('cs.lineGame'));
  await join(page, '5678');
  await page.getByRole('button', { name: 'Run 5-Stand' }).click();
  await page.getByRole('button', { name: /Round 1/ }).click();
  await page.getByRole('button', { name: 'Gus Holloway, stand 2, target 5: miss' }).click();
  await page.getByLabel('Why is it changing?').fill('Visible piece');
  await page.getByRole('button', { name: 'Save the correction' }).click();
  await expect(page.getByRole('status')).toContainText('Round corrected.');
  await expect(page.getByRole('button', { name: /Round 1/ })).toContainText('Gus Holloway 21');
});

test('new squads and stations open with no signal', async ({ page }) => {
  await join(page);
  await expect(page.getByText(/Ready for no signal/)).toBeVisible();
  await offline(page, true);
  await typeCode(page, 'station-2');
  await expect(page.getByText('Scoring station 2 · Crossing pair.')).toBeVisible();
  await typeCode(page, 'squad-2');
  await expect(page.locator('.shooter-name')).toHaveText('Jace Castillo');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Leave squad' }).click();
  await page.getByText('Or pick the squad from the list').click();
  await page.getByRole('button', { name: 'Squad 3', exact: true }).click();
  await expect(page.locator('.shooter-name')).toHaveText('Emma Ruiz');
});

test('a squad done at one station can be scored at the next: the new sign switches stations', async ({ page }) => {
  await join(page);
  await typeCode(page, 'station-1');
  await typeCode(page, 'squad-3');
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Hit both' }).click();
  await page.getByRole('button', { name: 'Show totals to the squad' }).click();
  await page.getByRole('button', { name: 'Squad confirms' }).click();
  await typeCode(page, 'squad-3');
  await expect(page.getByRole('alert')).toContainText('Squad 3 is already done at station 1 · Springing teal.');
  await expect(page.getByRole('alert')).toContainText("Scan that station's sign first.");
  // The next station's code, right where the squad card is scanned.
  await typeCode(page, 'station-2');
  await expect(page.getByText('Scoring station 2 · Crossing pair.')).toBeVisible();
  await typeCode(page, 'squad-3');
  await expect(page.locator('.shooter-name')).toHaveText('Emma Ruiz');
});

test.describe('organizer', () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });
  test('5-Stand settings, and one sign for the whole line', async ({ page }) => {
    await addFiveStand(page);
    const settings = page.getByRole('group', { name: '5-Stand settings' });
    await expect(settings.getByLabel(/One scorer runs the whole line/)).toBeChecked();
    await settings.getByLabel(/Counts toward High Overall/).uncheck();
    await expect(page.getByRole('status').last()).toContainText('5-Stand has its own results only.');
    await settings.getByLabel(/Shooters can shoot it again/).check();
    await settings.getByLabel('Who shoots').selectOption('squads');
    await page.reload();
    await expect(settings.getByLabel(/Shooters can shoot it again/)).toBeChecked();
    await expect(settings.getByLabel('Who shoots')).toHaveValue('squads');

    await page.goto('/admin/demo-event/squads');
    await page.getByRole('link', { name: 'Print station signs (6)' }).click();
    await expect(page.locator('.psign')).toHaveCount(6);
    await expect(page.locator('.psign').last()).toContainText('One scorer runs the line');

    await page.goto('/admin/demo-event/stations');
    await settings.getByLabel(/One scorer runs the whole line/).uncheck();
    await page.goto('/admin/demo-event/print/stations');
    await expect(page.locator('.psign')).toHaveCount(10);
  });
});
