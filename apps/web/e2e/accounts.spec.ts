import { expect, test, type Page } from '@playwright/test';

// Accounts, organizations and invites in the demo (you're the owner of Cedar Creek Gun Club and the Birdline admin).
test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });
const toast = (page: Page) => page.getByRole('status').last();

test('an owner invites a coach, the invite link is accepted, and roles can change', async ({ page }) => {
  await page.goto('/account');
  const orgs = page.getByRole('region', { name: 'Your organizations' });
  await expect(orgs).toContainText('Cedar Creek Gun Club');
  await expect(orgs).toContainText('Owner');
  await orgs.getByRole('link', { name: /Cedar Creek Gun Club/ }).click();

  await expect(page.getByRole('table', { name: 'Members' })).toContainText('coach@demo');
  const form = page.getByRole('form', { name: 'Invite someone' });
  await form.getByLabel('Email').fill('New.Coach@Example.com');
  await form.getByLabel('Role').selectOption('coach');
  await form.getByRole('button', { name: 'Create invite' }).click();
  await expect(toast(page)).toContainText('Invite ready for new.coach@example.com');
  const link = await form.getByLabel('Invite link').inputValue();
  expect(link).toMatch(/\/invite\/inv-\d+$/);
  await expect(page.getByRole('region', { name: 'Pending invites' })).toContainText('new.coach@example.com · Coach');

  // The invitee opens the link (the demo plays them too).
  await page.goto(new URL(link).pathname);
  await expect(page.getByRole('heading', { name: 'Cedar Creek Gun Club' })).toBeVisible();
  await expect(page.getByText('You’ve been invited to join Cedar Creek Gun Club as coach.')).toBeVisible();
  await page.getByRole('button', { name: 'Accept invite' }).click();
  await expect(toast(page)).toContainText('Welcome to Cedar Creek Gun Club.');
  await expect(page.getByRole('table', { name: 'Members' })).toContainText('new.coach@example.com');
  await expect(page.getByRole('region', { name: 'Pending invites' })).toHaveCount(0);

  // The link can't be used twice.
  await page.goto(new URL(link).pathname);
  await expect(page.getByRole('heading', { name: 'This invite was already used' })).toBeVisible();

  // Roles: the last owner can't step down.
  await page.goto('/account');
  await page.getByRole('link', { name: /Cedar Creek Gun Club/ }).click();
  await page.getByLabel('Role for new.coach@example.com').selectOption('organizer');
  await expect(toast(page)).toContainText('new.coach@example.com is now organizer.');
  await page.getByLabel('Role for organizer@demo').selectOption('coach');
  await expect(page.getByRole('alert').last()).toContainText('Every organization needs an owner');
});

test('the Birdline admin invites a new organization', async ({ page }) => {
  await page.goto('/account');
  await page.getByRole('link', { name: 'Birdline admin' }).click();
  const form = page.getByRole('form', { name: 'Invite a new organization' });
  await form.getByLabel('Organization name').fill('Hill Country Clays');
  await form.getByLabel('Owner’s email').fill('owner@hillcountry.test');
  await form.getByRole('button', { name: 'Create invite' }).click();
  await expect(toast(page)).toContainText('Invite ready: Hill Country Clays.');
  await expect(page.getByRole('region', { name: 'Waiting to accept' })).toContainText('Hill Country Clays · owner@hillcountry.test');
  const link = await form.getByLabel('Invite link').inputValue();

  await page.goto(new URL(link).pathname);
  await expect(page.getByText('You’ve been invited to start Hill Country Clays on Birdline as its owner.')).toBeVisible();
  await page.getByRole('button', { name: 'Accept invite' }).click();
  await expect(toast(page)).toContainText('Welcome to Hill Country Clays.');

  await page.goto('/birdline-admin');
  await expect(page.getByRole('table', { name: 'All organizations' })).toContainText('Hill Country Clays');
  await expect(page.getByRole('region', { name: 'Waiting to accept' })).toHaveCount(0);
});

test('the organizer console links to the account page', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Account' }).click();
  await expect(page).toHaveURL(/\/account$/);
});
