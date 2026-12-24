import { readFile } from 'node:fs/promises';
import { png } from './files';
import { expect, test, together } from './people';
import { QUERY } from './ports';

const isSpeaking = /\bspeaking\b/;

test('people hear each other over a direct connection', async ({ person }) => {
  const [ana, ben] = await together(person);
  await expect(ana.follow(ben)).toHaveAccessibleName(/connected directly/);
  await ana.page.getByRole('button', { name: 'Join voice' }).click();
  await expect(ben.follow(ana)).toHaveAccessibleName(/in voice chat/);
  await ben.page.getByRole('button', { name: 'Join voice' }).click();
  await expect(ana.follow(ben)).toHaveClass(isSpeaking);
  await expect(ben.follow(ana)).toHaveClass(isSpeaking);

  await ana.page.getByRole('button', { name: 'Mute' }).click();
  await expect(ben.follow(ana)).toHaveAccessibleName(/muted/);
  // A busy computer first plays what had already arrived. Then it stays quiet.
  await expect(async () => {
    for (let i = 0; i < 12; i += 1) {
      await expect(ben.follow(ana)).not.toHaveClass(isSpeaking, { timeout: 100 });
      await ben.page.waitForTimeout(120);
    }
  }).toPass({ timeout: 10_000 });

  await ben.page.getByRole('button', { name: 'Leave voice' }).click();
  await expect(ana.follow(ben)).not.toHaveAccessibleName(/voice/);
});

test('voice and files still work when browsers cannot connect directly', async ({ person }) => {
  const [ana, ben] = await together(person, { relayOnly: true });
  await expect(ana.follow(ben)).toHaveAccessibleName(/through a relay/);
  await ana.page.getByRole('button', { name: 'Join voice' }).click();
  await ben.page.getByRole('button', { name: 'Join voice' }).click();
  await expect(ana.follow(ben)).toHaveClass(isSpeaking);
  await expect(ben.follow(ana)).toHaveClass(isSpeaking);

  await ana.addFiles({ name: 'p.png', mimeType: 'image/png', buffer: png(700, 500, true) });
  const image = ben.page.getByRole('img', { name: 'p.png' });
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(700);
  await expect(ana.follow(ben)).toHaveAccessibleName(/through a relay/);
});

for (const relayOnly of [false, true]) {
  const route = relayOnly ? 'through a relay' : 'directly';
  test(`Firefox and Chromium work together ${route}`, async ({ person }) => {
    const [ana, ben] = await together(person, { firefox: true, relayOnly }, { relayOnly });
    await expect(ana.follow(ben)).toHaveAccessibleName(new RegExp(route));
    await ana.page.mouse.dblclick(500, 350);
    await ana.page.keyboard.type('from Firefox');
    await expect(ben.page.getByText('from Firefox')).toBeVisible();
    await ben.addFiles({ name: 'p.png', mimeType: 'image/png', buffer: png(700, 500, true) });
    await expect(ana.page.getByRole('img', { name: 'p.png' })).toBeVisible();

    await Promise.all(
      [ana, ben].map(({ page }) => page.getByRole('button', { name: 'Join voice' }).click()),
    );
    await expect(ana.follow(ben)).toHaveClass(isSpeaking);
    await expect(ben.follow(ana)).toHaveClass(isSpeaking);
    for (const [a, b] of [
      [ana, ben],
      [ben, ana],
    ] as const) {
      await expect(a.follow(b)).toHaveAccessibleName(new RegExp(route));
    }
  });
}

test('a board outlives the person who made it', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles({ name: 'p.png', mimeType: 'image/png', buffer: png(60, 40) });
  await ana.page.getByLabel('Board name').fill('Garden plans');
  await expect(ben.page.getByRole('img', { name: 'p.png' })).toBeVisible();
  const link = await ben.inviteLink();
  await ana.context.close();
  await expect(ben.page.getByText('Only you are here')).toBeVisible({ timeout: 40_000 });

  const cleo = await person('Cleo');
  await cleo.join(link);
  await expect(cleo.page.getByRole('img', { name: 'p.png' })).toBeVisible();
  await expect(cleo.page.getByLabel('Board name')).toHaveValue('Garden plans');
});

test('a board is still there after a reload, and edits made alone are shared later', async ({
  person,
}) => {
  const [ana, ben] = await together(person);
  await ana.addFiles({ name: 'p.png', mimeType: 'image/png', buffer: png(60, 40) });
  await expect(ben.page.getByRole('img', { name: 'p.png' })).toBeVisible();
  const boardUrl = ben.page.url();
  await ben.page.goto('about:blank');
  await expect(ana.page.getByText('Only you are here')).toBeVisible({ timeout: 40_000 });

  await ana.page.mouse.dblclick(250, 250);
  await ana.page.keyboard.type('written alone');
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForTimeout(500);
  await ana.page.reload();
  await expect(ana.page.getByRole('group', { name: 'Note: written alone' })).toBeVisible();
  await expect(ana.page.getByRole('img', { name: 'p.png' })).toBeVisible();

  // Ben's address has not changed, so Ana's new invite brings them back.
  await ben.page.goto(boardUrl);
  await expect(ben.page.getByRole('img', { name: 'p.png' })).toBeVisible();
  await ben.page.goto(await ana.inviteLink());
  await expect(ben.page.getByRole('group', { name: 'Note: written alone' })).toBeVisible();
});

test('of two links that are opened in quick succession, the last one wins', async ({ person }) => {
  const [ana, ben, cleo] = [await person('Ana'), await person('Ben'), await person('Cleo')];
  const links: string[] = [];
  for (const someone of [ana, ben]) {
    await someone.startBoard();
    await someone.page.mouse.dblclick(400, 300);
    await someone.page.keyboard.type(`from ${someone.name}`);
    await someone.page.keyboard.press('Escape');
    links.push(await someone.inviteLink());
  }
  const [first, second] = links as [string, string];

  // Keeps the first board from being opened until the second link is followed.
  const { promise: followed, resolve: follow } = Promise.withResolvers<void>();
  let waiting = 0;
  await cleo.page.route('**/*.wasm', async (route) => {
    waiting += 1;
    await followed;
    await route.continue();
  });
  await cleo.page.goto(first);
  await cleo.page.getByLabel('Your name').fill('Cleo');
  await cleo.page.getByRole('button', { name: 'Join the board' }).click();
  await expect(cleo.page.getByRole('button', { name: 'Opening the board' })).toBeVisible();
  await expect.poll(() => waiting).toBe(1);
  await cleo.page.evaluate((hash) => (location.hash = hash), new URL(second).hash);
  await expect(cleo.page.getByRole('button', { name: 'Opening the board' })).toBeVisible();
  follow();

  await expect(cleo.page.getByRole('group', { name: 'Note: from Ben' })).toBeVisible();
  await expect(cleo.page.getByRole('group', { name: 'Note: from Ana' })).toHaveCount(0);
  await cleo.sees(ben);
  await expect(ana.page.getByText('Only you are here')).toBeVisible();
});

test('three people all see each other', async ({ person }) => {
  const [ana, ben] = await together(person);
  const cleo = await person('Cleo');
  await cleo.join(await ben.inviteLink());
  for (const [a, b] of [
    [ana, cleo],
    [ben, cleo],
    [cleo, ana],
    [cleo, ben],
  ] as const) {
    await a.sees(b);
  }
  await cleo.page.mouse.dblclick(500, 350);
  await cleo.page.keyboard.type('hi both');
  await expect(ana.page.getByText('hi both')).toBeVisible();
  await expect(ben.page.getByText('hi both')).toBeVisible();
});

test('a saved copy can be opened as a new board', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles({ name: 'p.png', mimeType: 'image/png', buffer: png(60, 40) });
  await expect(ana.page.getByRole('img', { name: 'p.png' })).toBeVisible();
  await ana.page.getByLabel('Board name').fill('Keepsake');
  await ana.page.getByRole('button', { name: 'Board settings' }).click();
  const [download] = await Promise.all([
    ana.page.waitForEvent('download'),
    ana.page.getByRole('button', { name: 'Save a copy' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Keepsake.firemoss');

  // Someone who never had the board, so everything must come from the file.
  const ben = await person('Ben');
  await ben.page.goto(QUERY);
  await ben.page.getByLabel('Your name').fill('Ben');
  await ben.page.getByLabel('Saved board').setInputFiles({
    name: 'Keepsake.firemoss',
    mimeType: 'application/octet-stream',
    buffer: await readFile(await download.path()),
  });
  await expect(ben.page.getByRole('img', { name: 'p.png' })).toBeVisible();
  await expect(ben.page.getByLabel('Board name')).toHaveValue('Keepsake');
});

test('a damaged invite is explained', async ({ person }) => {
  const ana = await person('Ana');
  await ana.page.goto(QUERY);
  await ana.page.getByLabel('Have an invite link?').fill('https://example.org/#board=abc');
  await ana.page.getByRole('button', { name: 'Join the board' }).click();
  await expect(ana.page.getByRole('alert')).toContainText('invite');
  ana.problems.length = 0; // The page logs the failure as well.
});

test('an invite opened before the board is online still works', async ({ person }) => {
  const [ana, ben] = [await person('Ana'), await person('Ben')];
  await ana.page.goto(QUERY);
  await ana.page.getByLabel('Your name').fill('Ana');
  await ana.page.getByRole('button', { name: 'Start a new board' }).click();
  await ben.join(await ana.inviteLink());
  await ana.sees(ben);
});
