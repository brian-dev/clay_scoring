import { expect, test, type Page } from '@playwright/test';

// Managing shooters and squads after the import (demo event: Cedar Creek Classic).
test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

/** Accepts the next confirm/prompt (with `text` for a prompt). */
function answerNext(page: Page, text?: string) {
  page.once('dialog', (d) => void d.accept(text));
}
const toast = (page: Page) => page.getByRole('status').last();
const squad = (page: Page, n: number) => page.getByRole('group', { name: `Squad ${n}`, exact: true });

test('Shooters tab: add, check in, edit, withdraw and delete', async ({ page }) => {
  await page.goto('/admin/demo-event/shooters');
  await expect(page.getByText('10 registered · 10 in squads · 0 checked in')).toBeVisible();

  await page.getByRole('button', { name: '+ Add shooter' }).click();
  const form = page.getByRole('form', { name: 'Add a shooter' });
  await form.getByLabel('First name').fill('Kira');
  await form.getByLabel('Last name').fill('Lane');
  await form.getByLabel('Team').fill('Floresville Tigers');
  await form.getByLabel('Squad').selectOption({ label: 'Squad 3 (2/4)' });
  await form.getByLabel('Under 18').check();
  await form.getByRole('button', { name: 'Add shooter' }).click();
  await expect(toast(page)).toContainText('Kira Lane added to squad 3.');
  const roster = page.getByRole('list', { name: 'Shooters' });
  await expect(roster.getByRole('listitem').filter({ hasText: 'Kira Lane' })).toContainText('Floresville Tigers · Squad 3, #3');

  await page.getByLabel('Kira Lane checked in').check();
  await expect(toast(page)).toContainText('Kira Lane checked in.');
  await expect(page.getByRole('button', { name: 'Not checked in (10)' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Kira Lane' }).click();
  await page.getByRole('form', { name: 'Edit Kira Lane' }).getByLabel('Last name').fill('Lane-Ortiz');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page)).toContainText('Kira Lane-Ortiz saved.');

  await page.getByRole('button', { name: 'Edit Gus Holloway' }).click();
  answerNext(page);
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(toast(page)).toContainText('Gus Holloway withdrawn.');
  await page.getByRole('button', { name: 'Withdrawn (1)' }).click();
  await expect(roster.getByRole('listitem')).toHaveCount(1);
  await expect(roster).toContainText('WD');
  await page.getByRole('button', { name: /Everyone/ }).click();

  await page.getByRole('button', { name: 'Edit Kira Lane-Ortiz' }).click();
  answerNext(page);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toast(page)).toContainText('Kira Lane-Ortiz deleted.');
  await expect(roster.getByText('Kira Lane-Ortiz')).toHaveCount(0);
});

test('Squads tab: auto-squad, reorder, move, size, add, renumber, delete and reprint', async ({ page }) => {
  // Two walk-ups from the same team, not in a squad yet.
  await page.goto('/admin/demo-event/shooters');
  for (const first of ['Pia', 'Rex']) {
    await page.getByRole('button', { name: '+ Add shooter' }).click();
    const form = page.getByRole('form', { name: 'Add a shooter' });
    await form.getByLabel('First name').fill(first);
    await form.getByLabel('Last name').fill('Walker');
    await form.getByLabel('Team').fill('Pirates');
    await form.getByRole('button', { name: 'Add shooter' }).click();
    await expect(toast(page)).toContainText(`${first} Walker added.`);
  }

  await page.getByRole('link', { name: 'Squads & printing' }).click();
  answerNext(page);
  await page.getByRole('button', { name: 'Auto-squad 2 shooters' }).click();
  await expect(toast(page)).toContainText('2 shooters put in squads.');
  await expect(squad(page, 3)).toContainText('4/4');
  await expect(squad(page, 3)).toContainText('Pia Walker');

  // Reorder: Ray goes from first to second.
  await squad(page, 1).getByRole('button', { name: 'Move Ray Delgado down' }).click();
  await expect(toast(page)).toContainText('Ray Delgado moved down.');
  await expect(squad(page, 1).getByRole('listitem').first()).toContainText('Kaden Whitfield');

  // Move Emma to squad 2: over the size of 4, then raise the size to 5.
  await squad(page, 3).getByLabel('Move Emma Ruiz to another squad').selectOption({ label: 'To squad 2 (4/4)' });
  await expect(toast(page)).toContainText('Emma Ruiz moved to squad 2.');
  await expect(squad(page, 2)).toContainText('5/4 · over size');
  await page.getByLabel('Squad size').fill('5');
  await page.getByLabel('Squad size').press('Enter');
  await expect(toast(page)).toContainText('Squads hold up to 5 shooters.');
  await expect(squad(page, 2)).not.toContainText('over size');

  // Add, renumber and delete a squad.
  await page.getByRole('button', { name: '+ Add a squad' }).click();
  await expect(toast(page)).toContainText('Squad 4 added.');
  answerNext(page, '7');
  await squad(page, 4).getByRole('button', { name: 'Renumber' }).click();
  await expect(toast(page)).toContainText('Squad 4 is now squad 7.');
  answerNext(page);
  await squad(page, 7).getByRole('button', { name: 'Delete squad' }).click();
  await expect(toast(page)).toContainText('Squad 7 deleted.');
  await expect(squad(page, 7)).toHaveCount(0);

  // Print the cards, change a squad, and only that card needs reprinting.
  await page.getByRole('link', { name: /Print squad cards/ }).click();
  await expect(page.locator('.pcard')).toHaveCount(4); // 3 squads + practice
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.getByRole('link', { name: '← Back' }).click();
  await expect(page.getByText(/changed since squad cards were printed/)).toHaveCount(0);
  await squad(page, 1).getByRole('button', { name: 'Move Kaden Whitfield down' }).click();
  await expect(page.getByText(/Squad 1.*changed since squad cards were printed/)).toBeVisible();
  await expect(squad(page, 1).getByText('Reprint card')).toBeVisible();
  await page.getByRole('link', { name: 'Print changed cards (1)' }).click();
  await expect(page.locator('.pcard')).toHaveCount(1);
  await expect(page.locator('.pcard')).toContainText('Ray Delgado');
});

test('a shooter with scores stays in their squad and can only be withdrawn', async ({ page }) => {
  await page.goto('/admin/demo-event/squads');
  // One recorded score for Ray Delgado (squad 1), as a volunteer's phone would send it.
  await page.evaluate(() => {
    const now = new Date().toISOString();
    localStorage.setItem('cs.demo.scoring', JSON.stringify({
      taps: [{ id: 't1', shooter_id: 'd101', station_id: 'demo-st-1', squad_id: 'demo-sq-1', target_no: 1, result: 'hit', kind: 'official', device_id: 'x', device_ts: now, serverTs: now }],
      confirmed: [], disputes: [],
    }));
  });
  await page.reload();
  await expect(squad(page, 1).getByLabel('Move Ray Delgado to another squad')).toBeDisabled();
  await expect(squad(page, 1).getByLabel('Move Kaden Whitfield to another squad')).toBeEnabled();
  await expect(squad(page, 1)).toContainText("Scored: can't be deleted");

  await page.getByRole('link', { name: 'Shooters' }).click();
  await page.getByRole('button', { name: 'Edit Ray Delgado' }).click();
  const form = page.getByRole('form', { name: 'Edit Ray Delgado' });
  await expect(form.getByLabel('Squad')).toBeDisabled();
  await expect(form).toContainText('Has scores, so they stay in squad 1.');
  await expect(form).toContainText('can be withdrawn but not deleted');
  await expect(form.getByRole('button', { name: 'Delete' })).toHaveCount(0);
});

test('re-importing the same file adds only the new shooters', async ({ page }) => {
  await page.goto('/admin/demo-event/registration');
  await page.getByLabel('Paste CSV').fill('First,Last,Squad\nRay,Delgado,1\nnora,ORTIZ,2\nNew,Person,3');
  await page.getByRole('button', { name: 'Import 3 shooters' }).click();
  await expect(toast(page)).toContainText('Imported 1 new shooter; skipped 2 already registered.');
});
