import { expect, test } from '@playwright/test';

const CSV = `First Name,Last Name,Age,Gender,Team,Squad,Order,Email
Marcus,Okafor,52,M,Brush Country,4,1,marcus@example.com
Avery,Pruitt,15,F,Brush Country,4,2,
Owen,Price,11,M,,4,,
Dale,Hale,38,M,,5,,`;

test.use({ viewport: { width: 1100, height: 900 }, isMobile: false, hasTouch: false });

test('organizer imports registrations, then prints squad cards with QR codes', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: /Cedar Creek Classic/ }).click();
  await expect(page.getByText('Ready for the shoot?')).toBeVisible();

  await page.getByRole('link', { name: 'Registration' }).click();
  await page.getByLabel('Paste CSV').fill(CSV);
  await expect(page.getByText('4 shooters · 0 errors')).toBeVisible();
  // Preview shows the public board name: first and last name for everyone.
  await expect(page.getByRole('cell', { name: 'Avery Pruitt' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Intermediate Female' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Junior Male' })).toBeVisible();
  await page.getByRole('button', { name: 'Import 4 shooters' }).click();
  await expect(page.getByRole('status')).toContainText('Imported 4 new shooters. Created 2 squads and 1 teams.');

  await page.getByRole('link', { name: 'Squads & printing' }).click();
  await expect(page.getByText('Squad 4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Assign start stations/ }).click();
  await expect(page.getByRole('status')).toContainText('Start stations assigned.');

  await page.getByRole('link', { name: /Print squad cards/ }).click();
  await expect(page.locator('.pcard')).toHaveCount(6); // 5 squads + practice
  await expect(page.locator('.pcard .qr svg')).toHaveCount(6);
  await expect(page.locator('.pcard').filter({ hasText: 'PRACTICE' })).toHaveCount(1);
  const squad4 = page.locator('.pcard').filter({ hasText: 'Marcus Okafor' });
  await expect(squad4).toContainText('Avery Pruitt');
  await expect(squad4).toContainText('squad-4');
});

test('an import with problems is blocked until they are fixed', async ({ page }) => {
  await page.goto('/admin/demo-event/registration');
  await page.getByLabel('Paste CSV').fill('First,Division,Squad\n,Adult Male,1\nAl,Senior Male,two');
  await expect(page.getByText('Missing first name.')).toBeVisible();
  await expect(page.getByText('Division "Senior Male" doesn\'t match any division for this event.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Import/ })).toBeDisabled();
});

test('organizer adds a station and prints station signs', async ({ page }) => {
  await page.goto('/admin/demo-event/stations');
  const newRow = page.locator('tbody tr').last();
  await newRow.getByLabel('Station name').fill('Long crosser');
  await newRow.getByLabel('Targets').fill('12');
  await newRow.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('status')).toContainText('Station 6 added.');
  await expect(page.getByText('6 stations · 52 targets per shooter')).toBeVisible();

  await page.goto('/admin/demo-event/print/stations');
  await expect(page.locator('.psign')).toHaveCount(6);
  await expect(page.locator('.psign').last()).toContainText('Long crosser');
  await expect(page.locator('.psign .qr svg')).toHaveCount(6);
});

test('organizer removes the practice squad and can add it back', async ({ page }) => {
  await page.goto('/admin/demo-event/squads');
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Remove the practice squad' }).click();
  await expect(page.getByRole('status')).toContainText('Practice squad removed.');
  await expect(page.getByRole('button', { name: 'Add a practice squad' })).toBeVisible();
  await page.getByRole('button', { name: 'Add a practice squad' }).click();
  await expect(page.getByRole('status')).toContainText('Practice squad added.');
  await expect(page.getByRole('button', { name: 'Remove the practice squad' })).toBeVisible();
});

test('organizer adds a Whizbang game next to the sporting course, then removes it', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/admin/demo-event/stations');
  await page.getByRole('button', { name: '+ Add a game' }).click();
  await page.getByRole('combobox', { name: /^Game/ }).selectOption('whizbang');
  await page.getByRole('button', { name: 'Add Whizbang' }).click();
  await expect(page.getByRole('status')).toContainText('Whizbang added with 5 stations.');
  const game = page.getByRole('region', { name: 'Whizbang' });
  await expect(game).toContainText('5 stations');
  await expect(game).toContainText('50 targets');
  await expect(game).toContainText('5 true pairs');
  await expect(page.getByText('2 games · 10 stations')).toBeVisible();

  // Signs show the game name once the event has two games.
  await page.goto('/admin/demo-event/print/stations');
  await expect(page.locator('.psign').last()).toContainText('Whizbang · Station');

  await page.goto('/admin/demo-event/stations');
  await page.getByRole('button', { name: 'Remove Whizbang' }).click();
  await expect(page.getByRole('status')).toContainText('Whizbang removed.');
  await expect(page.getByRole('region', { name: 'Whizbang' })).toHaveCount(0);
});

test('the first game can be picked and changed, like any other', async ({ page }) => {
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    void d.accept();
  });
  await page.goto('/admin/demo-event/stations');
  const first = page.getByRole('region').first();

  // Its five stations become 5-Stand, with the same settings a second game gets.
  await page.getByRole('button', { name: 'Change the game' }).click();
  await page.getByRole('combobox', { name: /^Game/ }).selectOption('five_stand');
  await page.getByRole('button', { name: 'Use 5-Stand' }).click();
  await expect(page.getByRole('status').last()).toContainText('5-Stand is set up with 5 stations.');
  expect(asked[0]).toContain('Its 5 stations are replaced');
  const name = await first.getAttribute('aria-label');
  const settings = page.getByRole('group', { name: `${name} settings` });
  await expect(settings.getByLabel(/One scorer runs the whole line/)).toBeChecked();

  // A second game follows on; changing the first one moves its numbers along.
  await page.getByRole('button', { name: '+ Add a game' }).click();
  await page.getByRole('combobox', { name: /^Game/ }).selectOption('whizbang');
  await page.getByRole('button', { name: 'Add Whizbang' }).click();
  const second = page.getByRole('region', { name: 'Whizbang' });
  await expect(second.getByRole('row').nth(1)).toContainText('6');
  await first.getByRole('button', { name: 'Change the game' }).click();
  await page.getByRole('combobox', { name: /^Game/ }).selectOption('skeet');
  await page.getByRole('button', { name: 'Use Skeet' }).click();
  await expect(page.getByRole('status').last()).toContainText('set up with 9 stations.');
  await expect(second.getByRole('row').nth(1)).toContainText('10');

  // Back to your own stations: they stay, and can be edited and added to.
  await first.getByRole('button', { name: 'Change the game' }).click();
  await page.getByRole('button', { name: 'Keep these stations and edit them one by one' }).click();
  await expect(first).toContainText('Your own stations');
  await expect(first.getByLabel('Station name')).toHaveCount(10); // nine, and a blank one to add
});

test('an event with an empty first game asks which game it is', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/admin/demo-event/stations');
  await expect(page.getByRole('button', { name: 'Change the game' })).toBeVisible();
  for (let left = 4; left >= 0; left--) {
    await page.getByRole('button', { name: 'Remove', exact: true }).first().click();
    if (left) await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(left);
  }
  await expect(page.getByText('Pick your game')).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Add a game' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Set up my own stations' }).click();
  await expect(page.getByLabel('Station name')).toHaveCount(1);
  await page.getByRole('button', { name: 'Pick a game instead' }).click();
  await page.getByRole('combobox', { name: /^Game/ }).selectOption('trap_singles');
  await page.getByRole('button', { name: 'Use Trap singles' }).click();
  await expect(page.getByRole('status').last()).toContainText('set up with 5 stations.');
});
