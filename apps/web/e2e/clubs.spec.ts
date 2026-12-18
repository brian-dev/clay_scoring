import { expect, test, type Page } from '@playwright/test';

// Each club has its own practices, roster, address and look (demo mode).
test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

/** A second club in this browser's demo, where the demo person is a coach. */
async function addSecondClub(page: Page, mine = true) {
  await page.addInitScript((mine) => {
    if (localStorage.getItem('cs.demo.account')) return;
    const since = '2026-12-01T00:00:00Z';
    localStorage.setItem('cs.demo.account', JSON.stringify({
      seq: 0, invites: [],
      orgs: [
        { id: 'demo-org', name: 'Cedar Creek Gun Club', slug: 'cedar-creek', suspended: false, created_at: since },
        { id: 'org-oak', name: 'Oak Hill Youth Team', slug: 'oak-hill', suspended: false, created_at: since },
      ],
      members: [
        { org: 'demo-org', user: 'demo-user', email: 'organizer@demo', name: 'Demo Organizer', role: 'owner', since },
        ...(mine ? [{ org: 'org-oak', user: 'demo-user', email: 'organizer@demo', name: 'Demo Organizer', role: 'coach', since }] : []),
      ],
    }));
  }, mine);
}

test('with one club, /coach and old bookmarks move on to the club’s address', async ({ page }) => {
  await page.goto('/coach');
  await expect(page).toHaveURL(/\/t\/cedar-creek\/coach$/);
  await expect(page.locator('.band .mark')).toContainText('Cedar Creek Gun Club');
  await page.goto('/coach/roster');
  await expect(page).toHaveURL(/\/t\/cedar-creek\/coach\/roster$/);
  await page.goto('/t/cedar-creek');
  await expect(page).toHaveURL(/\/t\/cedar-creek\/coach$/);
  // People are managed in one place: the organization page.
  await page.goto('/coach/access');
  await expect(page).toHaveURL(/\/org\/demo-org$/);
  await page.getByRole('link', { name: 'Go to practices' }).click();
  await expect(page).toHaveURL(/\/t\/cedar-creek\/coach$/);
});

test('two clubs: pick one, and rosters and practices stay apart', async ({ page }) => {
  await addSecondClub(page);
  await page.goto('/coach/roster');
  const clubs = page.getByRole('region', { name: 'Your clubs' });
  await expect(clubs).toContainText('Which club?');
  await expect(page.locator('.band .mark')).toContainText('Birdline');
  await clubs.getByRole('link', { name: /Oak Hill/ }).click();
  await expect(page).toHaveURL(/\/t\/oak-hill\/coach\/roster$/);
  await expect(page.locator('.band .mark')).toContainText('Oak Hill Youth Team');

  // Oak Hill starts empty; add someone.
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  const row = page.getByRole('row').last();
  await row.getByLabel('First name').fill('Olive');
  await row.getByLabel('Last name').fill('Oakes');
  await row.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('status')).toContainText('Olive saved.');
  await page.getByRole('link', { name: 'Practices', exact: true }).click();
  await page.getByRole('button', { name: 'Everyone' }).click();
  await page.getByRole('button', { name: 'Start practice with 1' }).click();
  await expect(page).toHaveURL(/\/t\/oak-hill\/coach\/p\//);
  await expect(page.getByRole('heading', { name: 'Practice' })).toBeVisible();
  const practice = new URL(page.url()).pathname.split('/').pop();

  // A coach there isn't an owner: no Look or People tab.
  await page.getByRole('link', { name: 'All practices' }).click();
  await expect(page.getByRole('link', { name: 'Look', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'People' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Switch club' }).click();
  await page.getByRole('link', { name: /Cedar Creek/ }).click();
  await expect(page.getByText('No practices yet.')).toBeVisible();
  await page.getByRole('link', { name: 'Roster & parents' }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(8);

  // One club's practice doesn't open under another's address.
  await page.goto(`/t/cedar-creek/coach/p/${practice}`);
  await expect(page.getByRole('alert')).toContainText("isn't one of Cedar Creek Gun Club's");
});

test('an owner sets the club’s look, and it shows at the club’s address before sign-in', async ({ page }) => {
  await page.goto('/t/cedar-creek/coach/look');
  await expect(page.getByLabel(/Sponsor names/)).toHaveCount(0);
  await page.locator('.theme-card', { hasText: 'Varsity' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'varsity');
  await page.getByLabel('Title in the header').fill('Cedar Creek Clays');
  await page.getByRole('button', { name: 'Save look' }).click();
  await expect(page.getByRole('status')).toContainText('Look saved');

  await page.goto('/t/cedar-creek/coach');
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'varsity');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('Cedar Creek Gun Club coaches')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'varsity');
  await expect(page.locator('.band .mark')).toContainText('Cedar Creek Clays');

  // Plain /coach is Birdline's until someone signs in.
  // Reached by the in-app menu, because the demo signs back in on a page reload.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('link', { name: /Team practices/ }).click();
  await expect(page).toHaveURL(/:4173\/coach$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'birdline');
  await expect(page.locator('.band .mark')).toContainText('Birdline');
});

test('someone else’s club, and an address with no club', async ({ page }) => {
  await addSecondClub(page, false);
  await page.goto('/t/oak-hill/coach/roster');
  await expect(page.getByRole('region', { name: 'Your clubs' })).toContainText('You don’t coach Oak Hill Youth Team');
  await expect(page.getByRole('table')).toHaveCount(0);
  await page.goto('/t/nowhere');
  await expect(page.getByRole('region', { name: 'No such club' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your clubs' })).toHaveCount(0);
});
