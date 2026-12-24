import type { Page } from '@playwright/test';
import { png } from './files';
import { BUILD_MS, Keeper, build } from './keeper';
import { expect, test, type Person } from './people';

let program = '';
let keeper: Keeper;

test.beforeAll(async () => {
  test.setTimeout(BUILD_MS);
  program = await build('--bin', 'fire-moss-keeper');
});
test.beforeEach(async () => {
  keeper = await Keeper.start(program, '--name', 'the attic');
});
test.afterEach(() => keeper.remove());

/** Points the page at the keeper of this test instead of the usual address. */
async function knows(person: Person, address: string): Promise<void> {
  await person.page.addInitScript(
    (at) => localStorage.setItem('fire-moss:keeper-address', at),
    address,
  );
}

async function controlPage(person: Person): Promise<Page> {
  const page = await person.context.newPage();
  await page.goto(await keeper.command('open', '--print'));
  await expect(page.getByRole('heading', { name: 'Boards' })).toBeVisible();
  return page;
}

test('a board stays open after everyone has left', async ({ person }) => {
  // Three people in a row, and the program starts twice.
  test.slow();
  const ana = await person('Ana');
  // Nothing answers there, like where the app is not installed.
  await knows(ana, 'http://127.0.0.1:9');
  await ana.startBoard();
  await ana.page.getByLabel('Board name').fill('Moss garden');
  await ana.page.getByLabel('Board name').press('Enter');
  await ana.board.dblclick({ position: { x: 400, y: 300 } });
  await ana.page.keyboard.type('Water it at night');
  await ana.page.keyboard.press('Escape');
  await ana.addFiles({ name: 'moss.png', mimeType: 'image/png', buffer: png(60, 40) });
  await expect(ana.page.getByRole('img', { name: 'moss.png' })).toBeVisible();

  const control = await controlPage(ana);
  await expect(control.getByText('Nothing is kept online yet')).toBeVisible();

  await ana.page.getByRole('button', { name: 'Invite' }).click();
  const dialog = ana.page.getByRole('dialog', { name: 'Invite people' });
  await dialog.getByRole('button', { name: 'Keep online' }).click();
  await expect(dialog.getByRole('alert')).toContainText('did not answer');
  await expect(dialog.getByRole('link', { name: 'Get Fire Moss Keeper' })).toBeVisible();
  ana.problems.length = 0; // The browser logs the failed attempt as well.
  await dialog.getByLabel('Address of the app').fill(keeper.address);
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.getByText('Agree in the app to finish.')).toBeVisible();

  await expect(control.getByText('asks to keep “Moss garden” online')).toBeVisible();
  await control.getByRole('button', { name: 'Keep Moss garden online' }).click();
  await expect(control.getByText('Online. Ana here now')).toBeVisible();
  await expect(control.getByText('with 1 file', { exact: false })).toBeVisible();

  await expect(dialog.getByText('Kept online by the attic.')).toBeVisible();
  await expect(dialog.getByText('Links that you copy from now on work at any time')).toBeVisible();
  const link = await dialog.getByLabel('Invite link').inputValue();
  await dialog.getByRole('button', { name: 'Close' }).click();
  // The keeper is not a person.
  await expect(ana.page.getByText('Only you are here')).toBeVisible();
  await expect(ana.page.getByRole('button', { name: /^Follow/ })).toHaveCount(0);
  await ana.page.close();
  await expect(control.getByText('Online. Nobody else here')).toBeVisible();

  const ben = await person('Ben');
  await ben.join(link);
  await expect(ben.page.getByLabel('Board name')).toHaveValue('Moss garden');
  await expect(ben.page.getByText('Water it at night')).toBeVisible();
  const picture = ben.page.getByRole('img', { name: 'moss.png' });
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(60);
  await expect(ben.page.getByText('Kept online by the attic')).toBeVisible();
  await ben.page.getByLabel('Board name').fill('Moss garden, watered');
  await expect(control.getByText('Moss garden, watered')).toBeVisible();
  await ben.page.close();
  await control.close();

  await keeper.stop();
  await keeper.run();
  const cleo = await person('Cleo');
  await cleo.join(link);
  await expect(cleo.page.getByLabel('Board name')).toHaveValue('Moss garden, watered');
  await expect(cleo.page.getByRole('img', { name: 'moss.png' })).toBeVisible();
});

test('an earlier moment can be seen after everyone has left', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await keeper.command('add', await ana.inviteLink());
  await expect(ana.page.getByText('Kept online by the attic')).toBeVisible();
  // The first link does not name the keeper.
  const link = await ana.inviteLink();
  await ana.addFiles({ name: 'fern.png', mimeType: 'image/png', buffer: png(80, 50) });
  await expect(ana.page.getByRole('img', { name: 'fern.png' })).toBeVisible();
  await ana.page.getByRole('button', { name: 'Board history' }).click();
  const panel = ana.page.getByRole('complementary', { name: 'Board history' });
  await panel.getByLabel('Save the board as it is now').fill('With the fern');
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Look at With the fern' })).toBeVisible();
  await ana.page.getByRole('img', { name: 'fern.png' }).click();
  await ana.page.keyboard.press('Delete');
  await expect(ana.page.getByRole('img', { name: 'fern.png' })).toHaveCount(0);

  // The moment and the picture that only the moment needs.
  const control = await controlPage(ana);
  await expect(control.getByText('with 2 files', { exact: false })).toBeVisible();
  await expect(control.getByText('no longer needed')).toHaveCount(0);
  await ana.page.close();
  await expect(control.getByText('Online. Nobody else here')).toBeVisible();

  const ben = await person('Ben');
  await ben.join(link);
  await ben.page.getByRole('button', { name: 'Board history' }).click();
  await ben.page.getByRole('button', { name: 'Look at With the fern' }).click();
  const past = ben.page.getByRole('region', { name: 'The board as it was' });
  const picture = past.getByRole('img', { name: 'fern.png' });
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(80);
});

test('the command line and the page show the same boards', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.getByLabel('Board name').fill('Shed');
  const link = await ana.inviteLink();
  expect(await keeper.command('list')).toContain('No boards yet');
  expect(await keeper.command('add', link)).toContain('from now on');
  await expect(ana.page.getByText('Kept online by the attic')).toBeVisible();
  await expect.poll(() => keeper.command('list')).toMatch(/online .* Shed$/);

  const control = await controlPage(ana);
  await control.getByRole('button', { name: 'Stop keeping Shed online' }).click();
  await control.getByRole('button', { name: 'Stop and keep the copy' }).click();
  await expect(control.getByText('Not kept online. The copy is still here.')).toBeVisible();
  await expect(ana.page.getByText('Kept online by the attic')).toHaveCount(0);
  await control.getByRole('button', { name: 'Delete the copy of Shed' }).click();
  await control.getByRole('button', { name: 'Delete the copy', exact: true }).click();
  await expect(control.getByText('Nothing is kept online yet')).toBeVisible();

  // A browser without the key sees nothing.
  const stranger = await person('Stranger');
  await stranger.page.goto(keeper.address);
  await expect(stranger.page.getByRole('alert')).toContainText('may not see the boards yet');
  await expect(stranger.page.getByRole('heading', { name: 'Boards' })).toBeHidden();
  stranger.problems.length = 0; // The browser logs the refusal as well.
});

test('a keeper gets the new link only from someone who wants that', async ({ person }) => {
  test.slow();
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.getByLabel('Board name').fill('Shed');
  const old = await ana.inviteLink('Can edit');
  await keeper.command('add', old);
  const kept = ana.page.getByText('Kept online by the attic');
  await expect(kept).toBeVisible();

  // Viewers see that it is kept online, but have nothing that a keeper could use.
  const vera = await person('Vera');
  await vera.join(await ana.inviteLink('Can only look'));
  await expect(vera.page.getByText('Kept online by the attic')).toBeVisible();
  await vera.page.getByRole('button', { name: 'Invite' }).click();
  await expect(
    vera.page.getByText('Links that you copy from now on work at any time'),
  ).toBeVisible();
  await expect(vera.page.getByRole('button', { name: /online on this computer/ })).toHaveCount(0);
  await vera.page.close();

  await ana.page.getByRole('button', { name: 'Invite' }).click();
  await ana.page.getByRole('button', { name: 'Replace the link' }).click();
  const replacing = ana.page.getByRole('dialog', { name: 'Replace the link?' });
  await expect(replacing.getByRole('checkbox', { name: 'the attic' })).toBeChecked();
  await replacing.getByRole('button', { name: 'Replace the link' }).click();
  await expect(ana.page.getByText('The old link no longer works')).toBeVisible();
  await ana.page.getByLabel('Board name').fill('Shed, locked');
  const link = await ana.inviteLink('Can edit');
  expect(link).not.toBe(old);
  await expect.poll(() => keeper.command('list')).toMatch(/online .* Shed, locked$/);
  await expect(kept).toBeVisible();

  const ben = await person('Ben');
  await ben.join(link);
  await ana.sees(ben);
  await ana.page.getByRole('button', { name: 'Invite' }).click();
  await ana.page.getByRole('button', { name: 'Remove Ben' }).click();
  const removing = ana.page.getByRole('dialog', { name: 'Remove Ben?' });
  // It could be his.
  await expect(removing.getByRole('checkbox', { name: 'the attic' })).not.toBeChecked();
  await removing.getByRole('button', { name: 'Remove Ben' }).click();
  await expect(ana.page.getByText('Ben no longer has access')).toBeVisible();
  await expect(kept).toHaveCount(0);
  await expect.poll(() => keeper.command('list')).toMatch(/outdated .* Shed, locked\n.*replaced/);
  const control = await controlPage(ana);
  await expect(control.getByText('Waiting for the new link')).toBeVisible();
});
