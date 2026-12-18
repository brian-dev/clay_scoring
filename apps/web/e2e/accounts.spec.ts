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

test('account settings: name, password, Google, and delete is blocked for the only owner', async ({ page }) => {
  await page.goto('/account');
  const profile = page.getByRole('form', { name: 'Profile' });
  await profile.getByLabel('Your name').fill('  Pat   Organizer ');
  await profile.getByRole('button', { name: 'Save name' }).click();
  await expect(toast(page)).toContainText('Name saved.');
  await page.reload();
  await expect(page.getByRole('form', { name: 'Profile' }).getByLabel('Your name')).toHaveValue('Pat Organizer');

  const signIn = page.getByRole('region', { name: 'Sign-in settings' });
  const pw = signIn.getByRole('form', { name: 'Password' });
  await pw.getByLabel('Set a password').fill('longenough1');
  await pw.getByLabel('Type it again').fill('different99');
  await pw.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByRole('alert').last()).toContainText('don’t match');
  await pw.getByLabel('Type it again').fill('longenough1');
  await pw.getByRole('button', { name: 'Set password' }).click();
  await expect(toast(page)).toContainText('Password set.');
  await expect(pw.getByRole('button', { name: 'Change password' })).toBeVisible();

  await signIn.getByRole('button', { name: 'Connect Google' }).click();
  await expect(toast(page)).toContainText('Google connected.');
  await expect(signIn).toContainText('Connected');

  const email = signIn.getByRole('form', { name: 'Change email' });
  await email.getByLabel('New email address').fill('pat@example.com');
  await email.getByRole('button', { name: 'Change email' }).click();
  await expect(toast(page)).toContainText('Check pat@example.com for a link');

  const del = page.getByRole('region', { name: 'Delete account' });
  await del.getByRole('button', { name: 'Delete account…' }).click();
  await expect(del.getByRole('alert')).toContainText('You’re the only owner of Cedar Creek Gun Club');
  await expect(del.getByRole('button', { name: 'Delete my account' })).toHaveCount(0);
});

test('the Birdline admin suspends and restores an account and an organization', async ({ page }) => {
  await page.goto('/birdline-admin');
  const accounts = page.getByRole('table', { name: 'All accounts' });
  await expect(accounts).toContainText('(you)');
  page.on('dialog', (d) => void d.accept());
  await accounts.getByRole('button', { name: /^Suspend .*coach/i }).first().click();
  await expect(toast(page)).toContainText('suspended.');
  await expect(accounts).toContainText('Suspended');
  await accounts.getByRole('button', { name: /^Unsuspend/ }).click();
  await expect(toast(page)).toContainText('can sign in again.');

  const orgs = page.getByRole('table', { name: 'All organizations' });
  await orgs.getByRole('button', { name: 'Suspend Cedar Creek Gun Club' }).click();
  await expect(toast(page)).toContainText('Cedar Creek Gun Club suspended.');
  await expect(orgs).toContainText('Suspended');
  await orgs.getByRole('button', { name: 'Turn Cedar Creek Gun Club back on' }).click();
  await expect(toast(page)).toContainText('Cedar Creek Gun Club is back on.');
});

test('Terms and Privacy pages are linked from sign-in and the home page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy Policy', level: 1 })).toBeVisible();
  await expect(page.getByText('We don’t sell personal information')).toBeVisible();
  await page.getByRole('link', { name: 'Terms of Use' }).click();
  await expect(page.getByRole('heading', { name: 'Terms of Use', level: 1 })).toBeVisible();
});

test('a new account must confirm it is 18 or older; saying under 18 removes it', async ({ page }) => {
  await page.goto('/account?adultCheck=1');
  const gate = page.getByRole('form', { name: 'Confirm your age' });
  await expect(gate.getByRole('heading', { name: 'Birdline accounts are for adults' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your organizations' })).toHaveCount(0);
  await expect(gate.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await gate.getByRole('button', { name: 'I’m under 18' }).click();
  await expect(page.getByRole('region', { name: 'Account removed' })).toContainText('Birdline accounts are for adults');

  // An adult confirms and carries on; the organizer console asks too.
  await page.goto('/admin?adultCheck=1');
  const again = page.getByRole('form', { name: 'Confirm your age' });
  await again.getByLabel(/I confirm I’m 18 or older/).check();
  await again.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('form', { name: 'Confirm your age' })).toHaveCount(0);
  await page.goto('/account');
  await expect(page.getByRole('region', { name: 'Your organizations' })).toContainText('Cedar Creek Gun Club');
});
