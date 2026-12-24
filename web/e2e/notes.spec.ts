import { readFile } from 'node:fs/promises';
import { expect, test, together } from './people';

test('notes are formatted, and anyone can tick the boxes', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.mouse.dblclick(500, 350);
  await ana.page.keyboard.type('# Plan\n**now**\n\n- [ ] moss\n');
  // The editor continues the list by itself.
  await ana.page.keyboard.type('fire');
  await ana.page.keyboard.press('Escape');
  for (const { page } of [ana, ben]) {
    await expect(page.getByRole('heading', { name: 'Plan' })).toBeVisible();
    await expect(page.locator('strong')).toHaveText('now');
    await expect(page.getByRole('checkbox')).toHaveCount(2);
  }
  await ben.page.getByRole('checkbox').first().click();
  for (const { page } of [ana, ben]) {
    await expect(page.getByRole('checkbox').first()).toBeChecked();
    await expect(page.getByRole('checkbox').last()).not.toBeChecked();
  }
});

test('the buttons format the text', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.mouse.dblclick(500, 350);
  await ana.page.keyboard.type('wild');
  await ana.page.keyboard.press('Control+a');
  await ana.page.getByRole('button', { name: 'Bold (Ctrl+B)' }).click();
  await ana.page.getByRole('button', { name: 'Heading' }).click();
  await ana.page.keyboard.press('Escape');
  await expect(ana.page.getByRole('heading', { name: 'wild' }).locator('strong')).toBeVisible();
});

test('a spreadsheet calculates for everyone', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.keyboard.press('s');
  await ana.page.mouse.click(500, 350);
  const cell = ({ page }: typeof ana, ref: string) => page.locator(`[data-ref=${ref}]`);
  await expect(ana.page.getByRole('textbox', { name: 'A1, empty' })).toBeFocused();
  await ana.page.keyboard.type('12\n30\n');
  await ana.page.keyboard.type('=SUM(');
  // Dragging over cells writes the range into the formula.
  await cell(ana, 'A1').hover();
  await ana.page.mouse.down();
  await cell(ana, 'A2').hover();
  await ana.page.mouse.up();
  await expect(ana.page.getByLabel('Contents of A3')).toHaveValue('=SUM(A1:A2');
  await ana.page.keyboard.type(')\n');
  for (const someone of [ana, ben]) await expect(cell(someone, 'A3')).toHaveText('42');

  await ben.page.getByRole('group', { name: 'Spreadsheet' }).dblclick();
  await expect(ben.page.getByRole('textbox', { name: 'A1, 12' })).toBeFocused();
  await ben.page.keyboard.type('70');
  await ben.page.keyboard.press('Tab');
  await expect(cell(ana, 'A3')).toHaveText('100');
  // Ana sees which cell Ben is in.
  await expect(cell(ana, 'B1')).toHaveAttribute('title', 'Ben');

  // Leaving a cell with Escape keeps the sheet open and the cell as it was.
  await ana.page.keyboard.type('oops');
  await ana.page.keyboard.press('Escape');
  await expect(cell(ana, 'A4')).toHaveText('');
  await expect(ana.page.getByRole('textbox', { name: 'A4, empty' })).toBeFocused();
  await ana.page.keyboard.press('Escape');

  const bar = ana.page.getByRole('toolbar', { name: 'Selected items' });
  const [download] = await Promise.all([
    ana.page.waitForEvent('download'),
    bar.getByText('Save').click(),
  ]);
  expect(download.suggestedFilename()).toBe('spreadsheet.csv');
  expect(await readFile(await download.path(), 'utf8')).toBe('\ufeff70\r\n30\r\n100');

  // What was saved can be opened again.
  await ana.addFiles(
    await download.path().then(async (path) => ({
      name: 'spreadsheet.csv',
      mimeType: 'text/csv',
      buffer: await readFile(path),
    })),
  );
  await expect(ben.page.getByRole('group', { name: 'Spreadsheet' })).toHaveCount(2);
  await expect(ben.page.locator('[data-ref=A3]').last()).toHaveText('100');
  await ana.page.keyboard.press('Delete');

  await ana.page.getByRole('group', { name: 'Spreadsheet' }).click();
  await bar.getByRole('button', { name: 'Turn into text' }).click();
  await expect(ben.page.getByRole('group', { name: /Note: \| 70 \|/ })).toBeVisible();
  await bar.getByRole('button', { name: 'Turn into spreadsheet' }).click();
  await expect(cell(ben, 'A3')).toHaveText('100');
});

test('formulas can be copied down a column', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await ana.page.keyboard.press('s');
  await ana.page.mouse.click(500, 350);
  await ana.page.keyboard.type('1\n2\n3\n');
  await ana.page.locator('[data-ref=B1]').click();
  await ana.page.keyboard.type('=A1*10\n');
  await ana.page.keyboard.press('ArrowUp');
  await ana.page.keyboard.press('Control+c');
  await ana.page.keyboard.press('ArrowDown');
  await ana.page.keyboard.press('Shift+ArrowDown');
  await ana.page.keyboard.press('Control+v');
  await expect(ana.page.locator('[data-ref=B2]')).toHaveText('20');
  await expect(ana.page.locator('[data-ref=B3]')).toHaveText('30');
  await ana.page.keyboard.press('Control+z');
  await expect(ana.page.locator('[data-ref=B3]')).toHaveText('');
});
