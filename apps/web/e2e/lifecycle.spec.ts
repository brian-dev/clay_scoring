import { expect, test, type Page } from '@playwright/test';

/** Answers the next confirm (or prompt, with `text`) and checks what it asked. */
function answerNext(page: Page, expectText: RegExp, text?: string) {
  page.once('dialog', async (d) => {
    expect(d.message()).toMatch(expectText);
    await d.accept(text);
  });
}

test.describe('organizer', () => {
  test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

  test('archives a live event (locking it), restores it, then moves it to Trash and back', async ({ page }) => {
    await page.goto('/admin/demo-event/event');
    answerNext(page, /still live.*locks it/);
    await page.getByRole('button', { name: 'Archive event' }).click();
    await expect(page.getByRole('status')).toContainText('Cedar Creek Classic archived and locked');
    const banner = page.getByRole('region', { name: 'Archived' });
    await expect(banner).toContainText('locked and read-only');
    await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeDisabled();
    await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('locked');

    await page.goto('/admin');
    await expect(page.getByText('No current events. Archived ones and Trash are below.')).toBeVisible();
    await page.getByRole('button', { name: 'Show archived (1)' }).click();
    const archived = page.getByRole('list', { name: 'Archived' });
    await expect(archived).toContainText('Cedar Creek Classic');
    await archived.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByRole('status')).toContainText('back on your list, still locked');
    await expect(page.getByRole('button', { name: /Cedar Creek Classic/ })).toBeVisible();

    await page.goto('/admin/demo-event/event');
    await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('locked');
    answerNext(page, /Move Cedar Creek Classic to Trash\? Its public leaderboard goes offline/);
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    const trash = page.getByRole('region', { name: 'In Trash' });
    await expect(trash).toContainText('will be removed for good on');

    answerNext(page, /Delete Cedar Creek Classic forever/, 'Cedar Creek');
    await trash.getByRole('button', { name: 'Delete forever now' }).click();
    await expect(page.getByRole('alert')).toContainText("didn't match");

    await page.goto('/admin');
    const list = page.getByRole('list', { name: 'Trash' });
    await expect(list).toContainText('Removed for good on');
    await list.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByRole('status')).toContainText('restored from Trash');
    await expect(page.getByRole('list', { name: 'Trash' })).toHaveCount(0);
  });
});

test('coach archives a practice, moves it to Trash and deletes it forever', async ({ page }) => {
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Everyone' }).click();
  await page.getByLabel('Name').fill('Tuesday practice');
  await page.getByRole('button', { name: 'Start practice with 8' }).click();
  await expect(page.getByRole('heading', { name: /Tuesday practice/ })).toBeVisible();

  answerNext(page, /locks Tuesday practice/);
  await page.getByRole('button', { name: 'Archive practice' }).click();
  await expect(page.getByRole('status')).toContainText('It still counts in season stats');
  await expect(page.getByRole('button', { name: '+ Add a round' })).toBeDisabled();

  await page.getByRole('link', { name: 'All practices' }).click();
  await expect(page.getByText('Tuesday practice')).toBeHidden();
  await page.getByRole('button', { name: 'Show archived (1)' }).click();
  await page.getByRole('list', { name: 'Archived' }).getByRole('link', { name: 'Open' }).click();

  answerNext(page, /Move Tuesday practice to Trash\? It drops out of season stats/);
  await page.getByRole('region', { name: 'Archived' }).getByRole('button', { name: 'Move to Trash' }).click();
  await expect(page.getByRole('region', { name: 'In Trash' })).toBeVisible();

  answerNext(page, /Delete Tuesday practice forever/, 'tuesday practice');
  await page.getByRole('button', { name: 'Delete forever now' }).click();
  await expect(page.getByRole('status')).toContainText('Tuesday practice deleted for good.');
  await expect(page).toHaveURL(/\/coach$/);
  await expect(page.getByText('Tuesday practice')).toBeHidden();
  await expect(page.getByRole('list', { name: 'Trash' })).toHaveCount(0);
});

test('a restored practice stays locked until the coach unlocks it', async ({ page }) => {
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Everyone' }).click();
  await page.getByRole('button', { name: 'Start practice with 8' }).click();
  answerNext(page, /locks/);
  await page.getByRole('button', { name: 'Archive practice' }).click();
  await page.getByRole('region', { name: 'Archived' }).getByRole('button', { name: 'Restore to my list' }).click();
  await expect(page.getByRole('status')).toContainText('Unlock it to change scores');
  await expect(page.getByRole('button', { name: '+ Add a round' })).toBeDisabled();
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('status')).toContainText('Practice unlocked');
  await expect(page.getByRole('button', { name: '+ Add a round' })).toBeEnabled();
});
