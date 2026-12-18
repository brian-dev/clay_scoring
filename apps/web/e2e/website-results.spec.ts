import { expect, test } from '@playwright/test';

// "Show winners on our website" on the Event tab (demo mode).
test('an organizer puts an event’s winners on the club’s website once results are final', async ({ page }) => {
  await page.goto('/admin/demo-event/event');
  const card = page.getByRole('region', { name: 'Results on your website' });
  const box = card.getByLabel('Show winners on our website');
  await expect(box).not.toBeChecked();

  // Teams and Results sit above Save event, and are saved with it.
  const save = page.getByRole('button', { name: 'Save event' });
  expect((await card.boundingBox())!.y).toBeLessThan((await save.boundingBox())!.y);
  expect((await page.getByLabel('How teams work').boundingBox())!.y).toBeLessThan((await save.boundingBox())!.y);
  await box.check();
  await expect(card).toContainText('Winners appear when the status is Locked');
  await save.click();
  await expect(page.getByRole('status')).toContainText('once the status is Locked');

  // It survives a reload and other saves, and locking the event finishes the job.
  await page.reload();
  await expect(box).toBeChecked();
  await page.getByLabel('Status').selectOption('locked');
  await save.click();
  await expect(page.getByRole('status')).toContainText('Event saved. Winners will show on your website within a minute or two.');
  await expect(card).toContainText('are in your club’s results feed');
  await expect(box).toBeChecked();

  await box.uncheck();
  await save.click();
  await expect(page.getByRole('status')).toContainText('off your website');
  await expect(box).not.toBeChecked();
});
