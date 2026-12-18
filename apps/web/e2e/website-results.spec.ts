import { expect, test } from '@playwright/test';

// "Show winners on our website" on the Event tab (demo mode).
test('an organizer puts an event’s winners on the club’s website once results are final', async ({ page }) => {
  await page.goto('/admin/demo-event/event');
  const card = page.getByRole('region', { name: 'Results on your website' });
  const box = card.getByLabel('Show winners on our website');
  await expect(box).not.toBeChecked();

  await box.check();
  await expect(page.getByRole('status')).toContainText('once the status is Locked');
  await expect(card).toContainText('Nothing shows yet.');

  // It survives a reload and other saves, and locking the event finishes the job.
  await page.reload();
  await expect(box).toBeChecked();
  await page.getByLabel('Status').selectOption('locked');
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByRole('status')).toContainText('Event saved.');
  await expect(card).toContainText('This event’s results are final');
  await expect(box).toBeChecked();

  await box.uncheck();
  await expect(page.getByRole('status')).toContainText('off your website');
  await expect(box).not.toBeChecked();
});
