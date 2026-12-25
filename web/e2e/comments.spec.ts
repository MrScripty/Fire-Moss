import type { Page } from '@playwright/test';
import { CUBE, png } from './files';
import { expect, test, together, type Person } from './people';

const picture = (name = 'photo.png') => ({
  name,
  mimeType: 'image/png',
  buffer: png(600, 400),
});

const bubble = ({ page }: Person) => page.getByRole('dialog', { name: /comment/i });
const pins = ({ page }: Person) =>
  page.getByRole('group', { name: 'Comments on the board' }).getByRole('button');

/** Where the pin points, in pixels of the page. */
async function tip(person: Person, index = 0): Promise<[number, number]> {
  const box = (await pins(person).nth(index).boundingBox())!;
  return [box.x, box.y + box.height];
}

async function say(person: Person, text: string) {
  await person.page.getByRole('textbox', { name: 'Comment', exact: true }).fill(text);
  await person.page.keyboard.press('Enter');
  await expect(bubble(person)).toBeHidden();
}

async function openFromList(person: Person, text: string) {
  const { page } = person;
  const list = page.getByRole('complementary', { name: 'Comments' });
  if (!(await list.isVisible())) await page.getByRole('button', { name: /^Comments/ }).click();
  await list.getByRole('button', { name: text }).click();
  await expect(bubble(person).getByText(text)).toBeVisible();
}

test('two people talk about an area of a picture', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles(picture());
  const image = ({ page }: Person) => page.getByRole('img', { name: 'photo.png' });
  await expect(image(ben)).toBeVisible();

  await ana.page.keyboard.press('c');
  const at = (await image(ana).boundingBox())!;
  await ana.drag(
    [at.x + at.width * 0.25, at.y + at.height * 0.5],
    [at.x + at.width * 0.5, at.y + at.height * 0.75],
  );
  await say(ana, 'Too dark here');

  // Ben is told, calmly, and finds the same place in his own view.
  await expect(ben.page.getByRole('button', { name: 'Comments, 1 unread' })).toBeVisible();
  await ben.page.mouse.move(640, 60);
  await ben.page.mouse.wheel(3000, 2000);
  await openFromList(ben, 'Too dark here');
  await expect(ben.page.getByRole('button', { name: 'Comments', exact: true })).toBeVisible();
  const theirs = (await image(ben).boundingBox())!;
  const [x, y] = await tip(ben);
  expect((x - theirs.x) / theirs.width).toBeCloseTo(0.5, 1);
  expect((y - theirs.y) / theirs.height).toBeCloseTo(0.5, 1);

  // Both answer at once, and neither answer is lost.
  await pins(ana).click();
  const reply = ({ page }: Person) => page.getByRole('textbox', { name: 'Reply' });
  await reply(ana).fill('Look at https://example.org/ref');
  await reply(ben).fill('Fixed\nin the next one');
  await Promise.all([reply(ana).press('Enter'), reply(ben).press('Enter')]);
  for (const someone of [ana, ben]) {
    await expect(bubble(someone).getByRole('listitem')).toHaveCount(3);
    await expect(bubble(someone).getByRole('link')).toHaveAttribute(
      'href',
      'https://example.org/ref',
    );
  }
  // Only your own words can be changed.
  await expect(bubble(ben).getByRole('button', { name: 'Edit this comment' })).toHaveCount(1);
  await bubble(ben).getByRole('listitem').filter({ hasText: 'Fixed' }).hover();
  await bubble(ben).getByRole('button', { name: 'Edit this comment' }).click();
  await ben.page.getByRole('textbox', { name: 'Edit the comment' }).fill('Fixed in version 2');
  await ben.page.keyboard.press('Enter');
  await expect(bubble(ana).getByText('Fixed in version 2')).toBeVisible();

  await bubble(ben).getByRole('button', { name: 'Resolve' }).click();
  await expect(pins(ben)).toHaveCount(0);
  await expect(bubble(ana).getByText('Resolved by Ben')).toBeVisible();
});

test('comments stay when what they are about moves, goes away and comes back', async ({
  person,
}) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles(picture());
  const item = ana.page.locator('[data-type=image]');
  await item.click({ position: { x: 20, y: 20 } });
  await ana.page.keyboard.press('Control+Alt+m');
  await say(ana, 'In the middle');
  const [x, y] = await tip(ana);
  // Not in the same place as before, as two quick clicks there open the picture.
  await item.click({ position: { x: 60, y: 60 } });
  const box = (await item.boundingBox())!;
  await ana.drag([box.x + 30, box.y + 30], [box.x + 130, box.y + 80]);
  await expect
    .poll(() => tip(ana))
    .toEqual([expect.closeTo(x + 100, 0), expect.closeTo(y + 50, 0)]);

  // Something laid over it is pointed out, and gone again with undo.
  const [overX, overY] = await tip(ana);
  await ana.page.keyboard.press('Escape');
  await ana.page.keyboard.press('n');
  await ana.page.mouse.click(overX - 20, overY - 20);
  await expect(pins(ana)).toHaveAccessibleName(/out of sight/);
  await ana.page.keyboard.press('Escape');
  await ana.page.keyboard.press('Escape');
  await ana.page.keyboard.press('Control+z');
  await expect(ana.page.locator('[data-type=note]')).toHaveCount(0);
  await expect(pins(ana)).not.toHaveAccessibleName(/out of sight/);
  await item.click({ position: { x: 20, y: 20 } });

  await ana.page.keyboard.press('Delete');
  await expect(item).toHaveCount(0);
  await expect(ana.page.getByText('The comment about it stays on the board')).toBeVisible();
  // It stays where the picture was last, not where the comment was made.
  expect(await tip(ana)).toEqual([expect.closeTo(x + 100, 0), expect.closeTo(y + 50, 0)]);
  await pins(ana).click();
  await expect(bubble(ana).getByText(/photo\.png, which is no longer on the board/)).toBeVisible();
  await ana.page.keyboard.press('Escape');

  // Undo brings the picture back, and never takes back what was said.
  await ana.page.keyboard.press('Control+z');
  await expect(item).toHaveCount(1);
  await pins(ana).click();
  await expect(bubble(ana).getByText(/no longer/)).toHaveCount(0);
  await ana.page.keyboard.press('Escape');
  for (let i = 0; i < 4; i += 1) await ana.page.keyboard.press('Control+z');
  await expect(item).toHaveCount(0);
  await expect(pins(ana)).toHaveCount(1);

  await ana.page.reload();
  await expect(pins(ana)).toHaveCount(1);
});

const media = (page: Page) =>
  page
    .locator('[data-item] video')
    .evaluate(({ paused, currentTime }: HTMLVideoElement) => ({ paused, currentTime }));

test('a moment in a clip is looked at alone, or together', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles('e2e/fixtures/bars.webm');
  const line = ana.page.getByLabel('Position in bars.webm');
  await expect(line).toBeVisible();
  await expect(ana.page.getByText(/\/ 0:0[1-9]/)).toBeVisible();
  const length = Number(await line.getAttribute('max'));
  const box = (await line.boundingBox())!;
  await ana.page.keyboard.press('c');
  await ana.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await say(ana, 'Cut here');
  // Pointing at the timeline did not move the clip.
  expect(await line.inputValue()).toBe('0');

  await ana.page.getByRole('button', { name: 'Play bars.webm' }).click();
  await expect.poll(async () => (await media(ben.page)).paused).toBe(false);
  await openFromList(ben, 'Cut here');
  await expect.poll(() => media(ben.page)).toMatchObject({ paused: true });
  await expect.poll(async () => (await media(ben.page)).currentTime).toBeCloseTo(length / 2, 0.9);
  await expect(bubble(ben).getByText('Only you see it like this')).toBeVisible();
  // Ana watches on, undisturbed.
  await ana.page
    .getByRole('button', { name: 'Play bars.webm' })
    .or(ana.page.getByRole('button', { name: 'Pause bars.webm' }))
    .waitFor();
  await expect(bubble(ana)).toBeHidden();
  await line.fill('0.2');
  await expect.poll(async () => (await media(ana.page)).currentTime).toBeLessThan(length / 2);
  expect((await media(ben.page)).currentTime).toBeCloseTo(length / 2, 0.9);

  await bubble(ben).getByRole('button', { name: 'Show everyone' }).click();
  await expect(bubble(ana).getByText('Cut here')).toBeVisible();
  for (const { page } of [ana, ben]) {
    await expect.poll(() => media(page)).toMatchObject({ paused: true });
    await expect.poll(async () => (await media(page)).currentTime).toBeCloseTo(length / 2, 1);
  }
  await expect(bubble(ben).getByText('Only you see it like this')).toBeHidden();
});

test('someone who is writing is asked first', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.keyboard.press('c');
  await ana.page.mouse.click(400, 300);
  await say(ana, 'What goes here?');
  await ben.page.mouse.dblclick(700, 500);
  await ben.page.keyboard.type('Thinking');
  await pins(ana).click();
  await bubble(ana).getByRole('button', { name: 'Show everyone' }).click();
  await expect(ben.page.getByText('Ana is showing everyone a comment')).toBeVisible();
  await ben.page.keyboard.type(' aloud');
  await expect(ana.page.getByText('Thinking aloud')).toBeVisible();
  await ben.page.getByRole('button', { name: 'Go there' }).click();
  await expect(bubble(ben).getByText('What goes here?')).toBeVisible();
});

test('a spot on a model stays on the model', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles({ name: 'cube.obj', mimeType: 'model/obj', buffer: Buffer.from(CUBE) });
  const canvas = ({ page }: Person) => page.locator('[data-type=model] canvas');
  for (const someone of [ana, ben]) await expect(canvas(someone)).toBeVisible();
  const drawn = ({ page }: Person) =>
    canvas({ page } as Person).evaluate((element: HTMLCanvasElement) => {
      const { width, height } = element;
      return element.getContext('2d')!.getImageData(width / 2, height / 2, 1, 1).data[3]! > 0;
    });
  for (const someone of [ana, ben]) await expect.poll(() => drawn(someone)).toBe(true);

  const box = (await canvas(ana).boundingBox())!;
  const middle = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await ana.page.keyboard.press('c');
  await ana.page.mouse.click(...middle);
  await say(ana, 'Round this edge');
  await expect(pins(ben)).toHaveAccessibleName(/Round this edge/);
  await expect(pins(ben)).not.toHaveAccessibleName(/out of sight/);
  const [x, y] = await tip(ben);
  expect([x, y]).toEqual([expect.closeTo(middle[0], 0), expect.closeTo(middle[1], 0)]);

  // Ana turns it to the side: the pin goes along, and then behind.
  await ana.page.mouse.dblclick(...middle);
  await expect(ana.page.getByRole('application', { name: /cube\.obj/ })).toBeFocused();
  await ana.page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await tip(ben))[0]).toBeLessThan(x - 3);
  for (let i = 0; i < 24; i += 1) await ana.page.keyboard.press('ArrowRight');
  await expect(pins(ben)).toHaveAccessibleName(/out of sight/);

  // Ben sees the spot again. The model of Ana does not move.
  const looks = (someone: Person) =>
    canvas(someone).evaluate((element: HTMLCanvasElement) => element.toDataURL());
  const before = await looks(ana);
  await openFromList(ben, 'Round this edge');
  await expect(pins(ben)).not.toHaveAccessibleName(/out of sight/);
  await expect(bubble(ben).getByText('Only you see it like this')).toBeVisible();
  const [backX] = await tip(ben);
  const shownAt = (await canvas(ben).boundingBox())!;
  expect(backX).toBeCloseTo(shownAt.x + shownAt.width / 2, 0);
  expect(await looks(ana)).toBe(before);
  await expect(pins(ana)).toHaveAccessibleName(/out of sight/);

  await ben.page.keyboard.press('Escape');
  await expect(pins(ben)).toHaveAccessibleName(/out of sight/);
});

test('files in a gallery and cells keep their comments, without a pointer', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles([picture('one.png')]);
  const image = ana.page.locator('[data-type=image]');
  await image.click();
  await ana.page.keyboard.press('c');
  await ana.page.keyboard.press('Enter');
  await say(ana, 'About the first');
  // Joins them into a gallery, which then shows the second.
  await ana.page.keyboard.press('Escape');
  await ana.addFiles([picture('two.png')]);
  await expect(image).toHaveCount(2);
  const [first, second] = [
    (await image.first().boundingBox())!,
    (await image.last().boundingBox())!,
  ];
  await ana.drag([second.x + 200, second.y + 100], [first.x + 150, first.y + 100]);
  await expect(ana.page.locator('[data-type=gallery]')).toBeVisible();
  await expect(ana.page.getByRole('img', { name: 'two.png' })).toBeVisible();
  await expect(pins(ben)).toHaveAccessibleName(/out of sight/);

  await openFromList(ben, 'About the first');
  await expect(ben.page.getByRole('img', { name: 'one.png' })).toBeVisible();
  await expect(ana.page.getByRole('img', { name: 'two.png' })).toBeVisible();
  await ben.page.keyboard.press('Escape');
  await expect(ben.page.getByRole('img', { name: 'two.png' })).toBeVisible();

  // A cell, from inside the spreadsheet.
  await ana.page.keyboard.press('Escape');
  await ana.page.keyboard.press('s');
  await ana.page.mouse.click(980, 560);
  await ana.page.keyboard.press('ArrowRight');
  await ana.page.keyboard.press('ArrowDown');
  await ana.page.keyboard.press('Control+Alt+m');
  await say(ana, 'Is this a sum?');
  await openFromList(ben, 'Is this a sum?');
  await expect(bubble(ben).getByText('Cell B2')).toBeVisible();
  const cell = (await ben.page.locator('[data-ref=B2]').boundingBox())!;
  const texts = await pins(ben).evaluateAll((all) =>
    all.map((pin) => [pin.getAttribute('aria-label'), pin.getBoundingClientRect()] as const),
  );
  const pin = texts.find(([label]) => label?.includes('sum'))![1];
  expect(pin.left).toBeCloseTo(cell.x + cell.width, -1);
  expect(pin.bottom).toBeCloseTo(cell.y, -1);
});
