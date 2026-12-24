import { png } from './files';
import { expect, Person, test, together } from './people';

/**
 * The browser's own picker cannot be used from a test, so these link a folder
 * of the private file system that every page has. It works the same otherwise.
 */
async function withFolder({ page, context }: Person): Promise<void> {
  const prepare = () => {
    const folder = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('renders', { create: true });
    Object.assign(window, {
      showDirectoryPicker: folder,
      showOpenFilePicker: async () => [
        await (await folder()).getFileHandle('render.png', { create: true }),
      ],
    });
    // Private folders never need permission. Others do, after every reload.
    let allowed = sessionStorage.getItem('reloaded') === null;
    const state = async () => (allowed ? 'granted' : 'prompt');
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: state,
      requestPermission: async () => {
        allowed = true;
        return state();
      },
    });
  };
  await context.addInitScript(prepare);
  await page.evaluate(prepare);
}

/** Saves a file the way programs do, which is in several steps. */
async function save({ page }: Person, name: string, content: Buffer | string): Promise<void> {
  await page.evaluate(
    async ({ name, data }) => {
      const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle('renders', { create: true });
      const file = await folder.getFileHandle(name, { create: true });
      for (const part of [bytes.slice(0, bytes.length / 2), bytes]) {
        const writer = await file.createWritable();
        await writer.write(part);
        await writer.close();
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    },
    { name, data: Buffer.from(content).toString('base64') },
  );
}

const width = ({ page }: Person, name: string) =>
  page
    .getByRole('group', { name: `Picture ${name}` })
    .getByRole('img')
    .evaluate((image: HTMLImageElement) => image.naturalWidth);

const files = ({ page }: Person) => page.getByRole('button', { name: 'Files on this board' });

test('a linked folder adds what programs save, for everyone', async ({ person }) => {
  const [ana, ben] = await together(person);
  await withFolder(ana);
  await save(ana, 'render.png', png(300, 200, true));
  await save(ana, 'notes.txt', 'one');
  await save(ana, '.hidden', 'x');
  await save(ana, 'render.png.tmp', 'x');

  await files(ana).click();
  const dialog = ana.page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Link a folder' }).click();
  // Nothing is shared before the person has seen what is in the folder.
  await expect(dialog.getByText('renders has 2 files')).toBeVisible();
  await dialog.getByText('2 items left out').click();
  await expect(dialog.getByText('.hidden: hidden')).toBeVisible();
  await expect(dialog.getByText('render.png.tmp: temporary or a backup')).toBeVisible();
  await expect(ben.page.locator('[data-item]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add 2 files and keep up' }).click();

  await expect.poll(() => width(ben, 'render.png')).toBe(300);
  await expect(ben.page.getByRole('group', { name: 'File notes.txt' })).toBeVisible();
  await files(ben).click();
  await expect(ben.page.getByText('Folder linked by Ana')).toBeVisible();
  await ben.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  await save(ana, 'render.png', png(500, 200, true));
  await expect.poll(() => width(ben, 'render.png')).toBe(500);
  await expect(
    ben.page.getByRole('button', { name: 'Version 2 of render.png. Show all versions' }),
  ).toBeVisible();

  // Saving the same again adds nothing, and deleting the file removes nothing.
  await save(ana, 'notes.txt', 'one');
  await save(ana, 'second.png', png(320, 200, true));
  await expect(ben.page.getByRole('group', { name: 'Gallery of 2 pictures' })).toBeVisible();
  await ana.page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await (await root.getDirectoryHandle('renders')).removeEntry('notes.txt');
  });
  await expect(dialog.getByText('2 files kept up to date')).toBeVisible();
  await expect(ben.page.getByRole('group', { name: 'File notes.txt' })).toBeVisible();
  await expect(ben.page.getByRole('button', { name: /of notes.txt. Show all/ })).toBeHidden();

  await dialog.getByRole('button', { name: 'Stop linking renders' }).click();
  await expect(dialog.getByRole('button', { name: 'Stop linking renders' })).toBeHidden();
  await save(ana, 'third.png', png(320, 200, true));
  await ana.page.waitForTimeout(4000);
  await expect(ben.page.getByRole('group', { name: 'Gallery of 2 pictures' })).toBeVisible();
});

test('a linked file goes on after a reload, once it is allowed again', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await withFolder(ana);
  const first = png(300, 200, true);
  await ana.addFiles({ name: 'render.png', mimeType: 'image/png', buffer: first });
  await save(ana, 'render.png', first);

  // It has the name of a picture on the board, so it belongs to that one.
  await files(ana).click();
  const dialog = ana.page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Link a file' }).click();
  await expect(dialog.getByText('Kept up to date')).toBeVisible();
  await save(ana, 'render.png', png(400, 200, true));
  await expect.poll(() => width(ana, 'render.png')).toBe(400);
  await expect(ana.page.locator('[data-item]')).toHaveCount(1);

  await ana.page.evaluate(() => sessionStorage.setItem('reloaded', 'yes'));
  await ana.page.reload();
  await expect(ana.board).toBeVisible();
  await save(ana, 'render.png', png(600, 200, true));
  await expect(
    ana.page.getByText('render.png can be kept up to date again once you allow it.'),
  ).toBeVisible();
  expect(await width(ana, 'render.png')).toBe(400);
  await ana.page.getByRole('button', { name: 'Allow' }).click();
  await expect.poll(() => width(ana, 'render.png')).toBe(600);
  await ana.page.getByRole('button', { name: 'Version 3 of render.png' }).click();
  await expect(ana.page.getByText('Kept up to date from render.png')).toBeVisible();
});

test('only one of two tabs reads a linked folder, and the other takes over', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await withFolder(ana);
  await save(ana, 'render.png', png(300, 200, true));
  await files(ana).click();
  const dialog = ana.page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Link a folder' }).click();
  await dialog.getByRole('button', { name: 'Add 1 file and keep up' }).click();
  await expect(dialog.getByText('1 file kept up to date. Last: render.png')).toBeVisible();

  const second = new Person('Ana', await ana.context.newPage(), ana.context, ana.problems);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await second.page.goto(await ana.inviteLink());
  await files(second).click();
  await expect(second.page.getByText('Kept up to date by another tab')).toBeVisible();
  await save(ana, 'render.png', png(400, 200, true));
  await expect(second.page.getByRole('button', { name: '2 versions of render.png' })).toBeVisible();

  await ana.page.close();
  await expect(second.page.getByText('1 file kept up to date')).toBeVisible();
  await save(second, 'render.png', png(500, 200, true));
  await expect(second.page.getByRole('button', { name: '3 versions of render.png' })).toBeVisible();
  await expect(second.page.locator('[data-item]')).toHaveCount(1);
});

test('browsers that cannot link files say so', async ({ person }) => {
  const ana = await person('Ana', { firefox: true });
  await ana.startBoard();
  await files(ana).click();
  await expect(ana.page.getByText('This browser does not offer that.')).toBeVisible();
  await expect(ana.page.getByRole('button', { name: 'Link a folder' })).toBeHidden();
});

test('a linked folder goes on when the link to the board is replaced', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await withFolder(ana);
  await save(ana, 'render.png', png(300, 200, true));
  await files(ana).click();
  await ana.page.getByRole('dialog').getByRole('button', { name: 'Link a folder' }).click();
  await ana.page.getByRole('button', { name: 'Add 1 file and keep up' }).click();
  await expect(ana.page.getByText('1 file kept up to date')).toBeVisible();
  await ana.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  const before = ana.page.url();
  await ana.page.getByRole('button', { name: 'Invite' }).click();
  await ana.page.getByRole('button', { name: 'Replace the link' }).click();
  await ana.page
    .getByRole('dialog', { name: 'Replace the link?' })
    .getByRole('button', { name: 'Replace the link' })
    .click();
  await expect(ana.page.getByText('The old link no longer works')).toBeVisible();
  expect(ana.page.url()).not.toBe(before);
  await save(ana, 'render.png', png(400, 200, true));
  await expect.poll(() => width(ana, 'render.png')).toBe(400);

  await ana.page.reload();
  await expect(ana.board).toBeVisible();
  await save(ana, 'render.png', png(500, 200, true));
  await expect.poll(() => width(ana, 'render.png')).toBe(500);
  await expect(ana.page.locator('[data-item]')).toHaveCount(1);
});

test('someone who may only look sees what is linked and cannot link anything', async ({
  person,
}) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  await ana.startBoard();
  await vera.join(await ana.inviteLink('Can only look'));
  await vera.sees(ana);
  await withFolder(vera);
  await files(vera).click();
  await expect(vera.page.getByRole('dialog')).toBeVisible();
  await expect(vera.page.getByText('Linked from your computer')).toHaveCount(0);
  await vera.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  await withFolder(ana);
  await save(ana, 'render.png', png(300, 200, true));
  await files(ana).click();
  await ana.page.getByRole('dialog').getByRole('button', { name: 'Link a folder' }).click();
  await ana.page.getByRole('button', { name: 'Add 1 file and keep up' }).click();
  await expect.poll(() => width(vera, 'render.png')).toBe(300);
  await files(vera).click();
  await expect(vera.page.getByText('Folder linked by Ana')).toBeVisible();
  await expect(vera.page.getByRole('button', { name: /^Link a/ })).toHaveCount(0);
  await vera.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await save(ana, 'render.png', png(400, 200, true));
  await vera.page.getByRole('button', { name: 'Version 2 of render.png' }).click();
  await expect(vera.page.getByRole('dialog', { name: 'Versions of render.png' })).toBeVisible();
  await expect(vera.page.getByRole('button', { name: /^Link/ })).toHaveCount(0);
});
