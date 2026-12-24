import { expect, test, together, type Person } from './people';

const panel = ({ page }: Person) => page.getByRole('search', { name: 'Search this board' });
const field = (person: Person) => panel(person).getByRole('combobox');
const options = (person: Person) => panel(person).getByRole('option');
const item = ({ page }: Person, name: string | RegExp) => page.getByRole('group', { name });

async function writeNote({ page }: Person, text: string, x: number, y: number) {
  await page.mouse.dblclick(x, y);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

/** Whether the middle of something is on the part of the board that the search leaves free. */
const inView = (person: Person, name: string | RegExp) => async () => {
  const found = item(person, name).first();
  const box = (await found.count()) > 0 ? await found.boundingBox() : null;
  const free = (await panel(person).count()) > 0 ? await panel(person).boundingBox() : null;
  if (!box) return false;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  return x > (free ? free.x + free.width : 0) && x < 1280 && y > 0 && y < 800;
};

test('what others wrote is found and gone to by keyboard alone', async ({ person }) => {
  const [ana, ben] = await together(person);
  await writeNote(ana, 'Buy lichen for the wall', 400, 300);
  await ana.page.mouse.move(640, 400);
  await ana.page.mouse.wheel(5000, 3000);
  await writeNote(ana, '# Lichen\nsamples', 500, 400);
  await ana.page.keyboard.press('s');
  await ana.page.mouse.click(900, 350);
  await ana.page.keyboard.type('kind\nlichen, dry\n');
  await ana.page.keyboard.press('Escape');
  await expect(item(ben, /Buy lichen/)).toBeVisible();

  await ben.page.keyboard.press('Control+k');
  await expect(field(ben)).toBeFocused();
  await ben.page.keyboard.type('LICHEN');
  await expect(options(ben)).toHaveCount(3);
  await expect(options(ben).first()).toContainText('# Lichen samples');
  await expect(options(ben).first()).toContainText('Note');
  await expect(options(ben).filter({ hasText: 'Cell A2' })).toContainText('lichen, dry');
  // Typing alone moves nothing.
  await expect(item(ben, /Buy lichen/)).toBeVisible();

  await ben.page.keyboard.press('ArrowDown');
  await expect.poll(inView(ben, /# Lichen/)).toBe(true);
  await ben.page.keyboard.press('ArrowDown');
  await expect.poll(inView(ben, /Buy lichen|Spreadsheet/)).toBe(true);
  // Going back leaves the board where it was.
  await ben.page.keyboard.press('Escape');
  await expect(panel(ben)).toHaveCount(0);
  await expect.poll(inView(ben, /Buy lichen/)).toBe(true);
  await expect(item(ben, /# Lichen/)).toHaveCount(0);

  await ben.page.keyboard.press('Control+f');
  await ben.page.keyboard.type('dry');
  await ben.page.keyboard.press('Enter');
  await expect(panel(ben)).toHaveCount(0);
  await expect.poll(inView(ben, 'Spreadsheet')).toBe(true);
  await expect(ben.page.locator('td.found')).toHaveText('lichen, dry');
  // It is selected, so the keyboard goes on from there, at the cell that was found.
  await ben.page.keyboard.press('Enter');
  await expect(ben.page.getByRole('textbox', { name: 'A2, lichen, dry' })).toBeFocused();
});

test('searching from a cell does not write in another one', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.keyboard.press('s');
  await ana.page.mouse.click(800, 350);
  await ana.page.keyboard.type('one\ntwo\nthree\nunfinished');
  await ana.page.keyboard.press('Control+f');
  await ana.page.keyboard.type('one');
  await ana.page.keyboard.press('ArrowDown');
  await expect(ana.page.locator('td.found')).toHaveText('one');
  await ana.page.keyboard.press('Enter');
  const cell = (ref: string) => ana.page.locator(`[data-ref=${ref}]`);
  for (const [ref, text] of [
    ['A1', 'one'],
    ['A2', 'two'],
    ['A3', 'three'],
    ['A4', 'unfinished'],
  ]) {
    await expect(cell(ref!)).toHaveText(text!);
  }
});

test('areas are listed to get around with, and files and the name are found', async ({
  person,
}) => {
  const ana = await person('Ana');
  await ana.startBoard();
  for (const [title, x] of [
    ['Moodboard', 200],
    ['Wiring', 700],
  ] as const) {
    await ana.page.keyboard.press('f');
    await ana.drag([x, 250], [x + 400, 550]);
    await ana.page.keyboard.type(title);
    await ana.page.keyboard.press('Enter');
    await ana.page.keyboard.press('Escape');
  }
  await ana.page.getByLabel('Board name').fill('Winter wiring');
  await ana.page.keyboard.press('Enter');
  const pdf = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(name) });
  await ana.addFiles([pdf('wiring v2.pdf'), pdf('other.pdf')]);
  // They are selected once they are all there, which must not undo what is chosen next.
  await expect(item(ana, 'File other.pdf')).toBeVisible();
  await ana.page.keyboard.press('Escape');

  await ana.page.getByRole('button', { name: 'Search this board' }).click();
  await expect(options(ana)).toHaveText([/Moodboard/, /Wiring/]);
  await ana.page.keyboard.press('ArrowDown');
  await ana.page.keyboard.press('ArrowDown');
  await ana.page.keyboard.press('Enter');
  await expect.poll(inView(ana, 'Area Wiring')).toBe(true);
  await expect(ana.page.getByRole('button', { name: 'Rename' })).toBeVisible();

  await ana.page.keyboard.press('Control+k');
  await ana.page.keyboard.type('wiring');
  await expect(options(ana)).toHaveCount(3);
  await expect(options(ana).first()).toContainText('Area');
  await expect(options(ana).filter({ hasText: 'The whole board' })).toContainText('Winter wiring');
  await options(ana).filter({ hasText: 'wiring v2.pdf' }).click();
  await expect(panel(ana)).toHaveCount(0);
  await expect(item(ana, 'File wiring v2.pdf')).toBeVisible();

  await ana.page.keyboard.press('Control+k');
  await ana.page.keyboard.type('zebra');
  await expect(panel(ana).getByRole('status')).toContainText('Nothing on this board has “zebra”');
});

test('comments are found by what was said in them', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.keyboard.press('c');
  await ana.page.mouse.click(400, 300);
  await ana.page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Move the pump?');
  await ana.page.keyboard.press('Enter');
  const pins = ben.page.getByRole('group', { name: 'Comments on the board' }).getByRole('button');
  await expect(pins).toHaveCount(1);
  await ben.page.mouse.move(640, 400);
  await ben.page.mouse.wheel(4000, 3000);

  await ben.page.keyboard.press('Control+k');
  await ben.page.keyboard.type('pump');
  await expect(options(ben)).toHaveCount(1);
  await expect(options(ben)).toContainText('Comment by Ana');
  await ben.page.keyboard.press('Enter');
  await expect(panel(ben)).toHaveCount(0);
  const bubble = ben.page.getByRole('dialog', { name: /comment/i });
  await expect(bubble.getByText('Move the pump?')).toBeInViewport();
});
