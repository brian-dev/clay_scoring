import { expect, test, type Page } from '@playwright/test';

// "Each squad is a team" on the demo event (it starts as "Teams and squads are separate").
test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

const toast = (page: Page) => page.getByRole('status').last();
const squad = (page: Page, n: number) => page.getByRole('group', { name: `Squad ${n}`, exact: true });

async function setMode(page: Page, label: string) {
  await page.goto('/admin/demo-event');
  page.once('dialog', (d) => void d.accept());
  await page.getByLabel('How teams work').selectOption({ label });
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(toast(page)).toContainText(`Teams: ${label.toLowerCase()}.`);
}

test('switching to squads-as-teams names every squad, and teams can be renamed', async ({ page }) => {
  await setMode(page, 'Each squad is a team');
  await page.goto('/admin/demo-event/squads');
  await expect(squad(page, 1).locator('.sq-team')).not.toContainText('No team');

  page.once('dialog', (d) => void d.accept('Pirate Patrol'));
  await page.getByRole('button', { name: "Rename squad 1's team" }).click();
  await expect(squad(page, 1)).toContainText('Pirate Patrol');
});

test('import in squads mode groups each team into one squad and flags big teams', async ({ page }) => {
  await setMode(page, 'Each squad is a team');
  await page.goto('/admin/demo-event/registration');
  const rows = ['First,Last,Team',
    'Ann,One,Hawks', 'Bo,Two,hawks', 'Cy,Three,Hawks',
    'Di,Four,Big Crew', 'Ed,Five,Big Crew', 'Flo,Six,Big Crew', 'Gil,Seven,Big Crew', 'Hal,Eight,Big Crew',
    'Ivy,Nine,'];
  await page.getByLabel('Paste CSV').fill(rows.join('\n'));
  await page.getByRole('button', { name: 'Import 9 shooters' }).click();
  await expect(page.getByRole('alert').last()).toContainText('Needs correcting: Big Crew has 5 (squads hold 4)');

  await page.goto('/admin/demo-event/squads');
  await expect(page.getByRole('status', { name: 'Squads to correct' })).toContainText('Big Crew');
  const team = (name: string) => page.getByRole('group', { name: /^Squad \d+$/ }).filter({ has: page.locator('.sq-team b', { hasText: new RegExp(`^${name}$`) }) });
  const hawks = team('Hawks');
  await expect(hawks).toHaveCount(1);
  await expect(hawks).toContainText('Ann One');
  await expect(hawks).toContainText('Bo Two');
  await expect(hawks).toContainText('Cy Three');
  await expect(team('Big Crew')).toContainText('over size');
});

