import { expect, test } from '@playwright/test';

test('scanning the sign-in sheet leaves only the name to type', async ({ page }) => {
  await page.goto('/score?join=volunteer-demo');
  await expect(page.getByRole('heading', { name: /Cedar Creek Classic/ })).toBeVisible();
  await expect(page.getByLabel('PIN')).toHaveCount(0);
  await expect(page.getByLabel('Event code')).toHaveCount(0);
  await page.getByLabel('Your name').fill('Pat');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Scan your station sign' })).toBeVisible();
  expect(page.url()).not.toContain('join=');
  // Scorers only: no referee queue.
  await expect(page.getByRole('link', { name: /referee/i })).toHaveCount(0);

  // Scanning it again keeps the phone signed in.
  await page.goto('/score?join=volunteer-demo');
  await expect(page.getByRole('status')).toContainText('You\'re signed in to');
  await expect(page.getByRole('heading', { name: 'Scan your station sign' })).toBeVisible();
});

test('a station sign scanned before signing in is remembered', async ({ page }) => {
  await page.goto('/score?station=station-3&join=volunteer-demo');
  await page.getByLabel('Your name').fill('Pat');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByText('Scoring station 3 · Rabbit.')).toBeVisible();
});

test('a replaced code says so, and the event code and PIN still work', async ({ page }) => {
  await page.goto('/score?join=old-code');
  await expect(page.getByRole('alert')).toContainText('This sign-in code no longer works');
  await page.getByLabel('Event code').fill('DEMO');
  await page.getByLabel('PIN').fill('1234');
  await page.getByLabel('Your name').fill('Pat');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Scan your station sign' })).toBeVisible();
});

test('a phone still signed in to another event can switch or stay', async ({ page }) => {
  await page.goto('/score');
  const oldSession = () =>
    page.evaluate(() => {
      localStorage.setItem('cs.session', JSON.stringify({ eventId: 'last-year', eventName: 'Last Year Shoot', staffId: 's', role: 'scorer', displayName: 'Pat' }));
      localStorage.setItem('cs.station', JSON.stringify({ id: 'old', number: 9, name: 'Old', targetCount: 8, presentations: [] }));
    });
  await oldSession();
  await page.goto('/score?join=volunteer-demo');
  await expect(page.getByText('This phone is signed in to Last Year Shoot.')).toBeVisible();
  await page.getByRole('button', { name: 'Stay in Last Year Shoot' }).click();
  await expect(page.getByText(/Station 9/).first()).toBeVisible();

  await page.goto('/score?join=volunteer-demo');
  await page.getByLabel('Your name').fill('Pat');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Scan your station sign' })).toBeVisible();
  await expect(page.getByText(/Station 9/)).toHaveCount(0);
});

test('organizer prints the sign-in sheet, and a new code stops the old one', async ({ page }) => {
  await page.goto('/admin/demo-event/squads');
  await page.getByRole('link', { name: 'Print volunteer sign-in sheet' }).click();
  await expect(page.locator('.pvol')).toHaveCount(1);
  await expect(page.locator('.pvol .qr svg')).toBeVisible();
  await expect(page.locator('.pvol')).toContainText('event code DEMO');
  const before = await page.locator('.pvol .qr').innerHTML();

  await page.getByRole('link', { name: '← Back' }).click();
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Make a new sign-in code' }).click();
  await expect(page.getByRole('status')).toContainText('New sign-in code made');
  await page.getByRole('link', { name: 'Print volunteer sign-in sheet' }).click();
  await expect(page.locator('.pvol .qr svg')).toBeVisible();
  expect(await page.locator('.pvol .qr').innerHTML()).not.toBe(before);

  await page.goto('/score?join=volunteer-demo');
  await expect(page.getByRole('alert')).toContainText('no longer works');
});
