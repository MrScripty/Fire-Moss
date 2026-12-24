import { readFile } from 'node:fs/promises';
import { png } from './files';
import { expect, test, together, type Person } from './people';

const picture = (name: string, width = 160, height = 120) => ({
  name,
  mimeType: 'image/png',
  buffer: png(width, height, true),
});

async function middle({ page }: Person, name: string): Promise<[number, number]> {
  const box = (await page.getByRole('group', { name }).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}

test('pictures dropped on each other become a gallery', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles([picture('a.png'), picture('b.png'), picture('c.png')]);
  await expect(ana.page.locator('[data-item]')).toHaveCount(3);
  await ana.page.keyboard.press('Escape');

  const [from, to] = [await middle(ana, 'Picture b.png'), await middle(ana, 'Picture a.png')];
  await ana.page.mouse.move(...from);
  await ana.page.mouse.down();
  await ana.page.mouse.move(...to, { steps: 10 });
  await expect(ana.page.getByText('Release to make a gallery')).toBeVisible();
  await ana.page.mouse.up();
  await ana.drag(await middle(ana, 'Picture c.png'), await middle(ana, 'Gallery of 2 pictures'));

  for (const { page } of [ana, ben]) {
    await expect(page.locator('[data-item]')).toHaveCount(1);
    await expect(page.getByRole('group', { name: 'Gallery of 3 pictures' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'c.png' })).toBeVisible();
  }
  await ben.page.getByRole('button', { name: 'Next' }).click();
  for (const { page } of [ana, ben]) {
    await expect(page.getByText('1 of 3')).toBeVisible();
    await expect(page.getByRole('img', { name: 'a.png' })).toBeVisible();
  }

  await ana.page.getByRole('button', { name: 'Take a.png out of the gallery' }).click();
  await expect(ben.page.getByRole('group', { name: 'Gallery of 2 pictures' })).toBeVisible();
  await expect(ben.page.getByRole('group', { name: 'Picture a.png' })).toBeVisible();
  await ana.page.keyboard.press('Control+z');
  await expect(ben.page.getByRole('group', { name: 'Gallery of 3 pictures' })).toBeVisible();
  await ana.page.getByRole('group', { name: /Gallery/ }).click({ position: { x: 20, y: 20 } });
  await ana.page.getByRole('button', { name: 'Separate all' }).click();
  await expect(ben.page.locator('[data-item]')).toHaveCount(3);
});

test('different kinds stay apart, and sounds and files make lists', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles([
    picture('a.png'),
    { name: 'one.pdf', mimeType: 'application/pdf', buffer: Buffer.from('1') },
    { name: 'two.pdf', mimeType: 'application/pdf', buffer: Buffer.from('2') },
  ]);
  await expect(ana.page.locator('[data-item]')).toHaveCount(3);
  await ana.page.keyboard.press('Escape');
  await ana.drag(await middle(ana, 'File one.pdf'), await middle(ana, 'File two.pdf'));
  await expect(ana.page.getByRole('group', { name: 'Gallery of 2 files' })).toBeVisible();
  await ana.drag(await middle(ana, 'Picture a.png'), await middle(ana, 'Gallery of 2 files'));
  await expect(ana.page.getByRole('group', { name: 'Gallery of 2 files' })).toBeVisible();
  await expect(ana.page.getByRole('group', { name: 'Picture a.png' })).toBeVisible();
});

test('diagrams stay connected', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.keyboard.press('r');
  await ana.drag([200, 200], [360, 280]);
  await ana.page.keyboard.press('Enter');
  await ana.page.keyboard.type('Start');
  await ana.page.keyboard.press('Escape');
  await expect(ben.page.getByRole('group', { name: 'Rectangle: Start' })).toBeVisible();

  // Pulling an arrow out of a shape makes the next one.
  const handle = (await ana.page.locator('[data-branch=right]').boundingBox())!;
  await ana.drag([handle.x + 13, handle.y + 13], [640, 240]);
  await ana.page.keyboard.type('Next');
  await ana.page.keyboard.press('Escape');
  await expect(ben.page.getByRole('group', { name: 'Rectangle: Next' })).toBeVisible();

  await ana.page.keyboard.press('d');
  await ana.drag([560, 420], [720, 540]);
  await ana.page.keyboard.press('a');
  await ana.drag([640, 250], [640, 480]);
  await expect(ben.page.getByRole('group', { name: 'Arrow' })).toHaveCount(2);

  const arrows = ben.page.locator('[data-type=shape]').filter({ has: ben.page.locator('svg') });
  await expect(arrows).toHaveCount(5);
  const first = ben.page.getByRole('group', { name: 'Arrow' }).first();
  const before = (await first.boundingBox())!;
  await ana.page.keyboard.press('Escape');
  await ana.drag([590, 230], [590, 130]);
  await expect.poll(async () => (await first.boundingBox())!.height).toBeGreaterThan(40);
  expect((await first.boundingBox())!.x).toBeCloseTo(before.x, -1);

  // Deleting a shape leaves the arrows in place.
  await ana.page.getByRole('group', { name: 'Rectangle: Next' }).focus();
  await ana.page.mouse.click(590, 130);
  await ana.page.keyboard.press('Delete');
  await expect(ben.page.getByRole('group', { name: 'Rectangle' })).toHaveCount(1);
  await expect(ben.page.getByRole('group', { name: 'Arrow' })).toHaveCount(2);
});

test('the colours stay on screen wherever the selection is', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.mouse.dblclick(600, 300);
  await ana.page.keyboard.type('colourful');
  await ana.page.keyboard.press('Escape');
  const bar = ana.page.getByRole('toolbar', { name: 'Selected items' });
  const place = (await bar.boundingBox())!;
  for (const [x, y] of [
    [0, 900],
    [0, -2400],
    [2000, 1500],
    [-4000, 0],
  ] as const) {
    await ana.page.mouse.wheel(x, y);
    await ana.page.waitForTimeout(50);
    expect(await bar.boundingBox()).toEqual(place);
  }
  await bar.getByRole('button', { name: 'Sky background' }).click();
  await ana.page.keyboard.press('1');
  await expect(ana.page.locator('.note.sky')).toBeVisible();

  // Small windows wrap the bars instead of cutting them off.
  for (const width of [900, 620, 380]) {
    await ana.page.setViewportSize({ width, height: 800 });
    for (const button of await ana.page.locator('.dock button').all()) {
      const box = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(800);
    }
  }
});

test('files can be saved one at a time or all together', async ({ person }) => {
  const [ana, ben] = await together(person);
  const [a, b] = [picture('same.png'), picture('same.png', 100, 100)];
  await ana.addFiles([a, b]);
  await expect(ben.page.getByRole('img')).toHaveCount(2);

  await ben.page.getByRole('group', { name: 'Picture same.png' }).first().click();
  const save = ben.page.getByRole('toolbar', { name: 'Selected items' }).getByText('Save');
  const [one] = await Promise.all([ben.page.waitForEvent('download'), save.click()]);
  expect(one.suggestedFilename()).toBe('same.png');
  const saved = await readFile(await one.path());
  expect(saved.equals(a.buffer) || saved.equals(b.buffer)).toBe(true);

  await ben.page.getByRole('button', { name: 'Files on this board' }).click();
  await expect(ben.page.getByRole('dialog').getByText('same.png')).toHaveCount(2);
  const [all] = await Promise.all([
    ben.page.waitForEvent('download'),
    ben.page.getByRole('button', { name: 'Save all as a zip file' }).click(),
  ]);
  expect(all.suggestedFilename()).toBe('board files.zip');
  const zip = await readFile(await all.path());
  expect(zip.includes(a.buffer) && zip.includes(b.buffer)).toBe(true);
  expect(zip.includes('same (2).png')).toBe(true);
});

test('the middle button moves the board and never adds anything', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') });
  const file = ana.page.getByRole('group', { name: 'File plan.pdf' });
  const before = (await file.boundingBox())!;

  // Starting on a button inside an item, which the left button would press.
  const button = (await file.getByRole('button', { name: 'Save plan.pdf' }).boundingBox())!;
  const from = [button.x + button.width / 2, button.y + button.height / 2] as const;
  await ana.page.mouse.move(...from);
  await ana.page.mouse.down({ button: 'middle' });
  await ana.page.mouse.move(from[0] - 120, from[1] + 70, { steps: 4 });
  await ana.page.mouse.up({ button: 'middle' });
  const paste = () =>
    ana.page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'selected somewhere');
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
    });
  // Linux pastes the selected text when the middle button is released.
  await paste();
  const after = (await file.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(-120, 0);
  expect(after.y - before.y).toBeCloseTo(70, 0);
  await expect(ana.page.locator('[data-item]')).toHaveCount(1);

  // Pasting with the keyboard right after still works.
  await ana.page.keyboard.press('Control');
  await paste();
  await expect(ana.page.getByRole('group', { name: 'Note: selected somewhere' })).toBeVisible();
});
