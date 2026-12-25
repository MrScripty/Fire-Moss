import type { Page } from '@playwright/test';
import { painted, png } from './files';
import { expect, test, together, type Person } from './people';

type Colour = readonly [number, number, number, number];
const RED: Colour = [220, 40, 40, 255];
const GREEN: Colour = [40, 180, 80, 255];
const BLUE: Colour = [40, 80, 220, 255];
const GREY: Colour = [128, 128, 128, 255];

/** Red and green above, blue and grey below. */
const quarters = (x: number, y: number) =>
  y < 150 ? (x < 200 ? RED : GREEN) : x < 200 ? BLUE : GREY;
const PICTURE = {
  name: 'quarters.png',
  mimeType: 'image/png',
  buffer: painted(400, 300, quarters),
};

const pictures = ({ page }: Person) => page.getByRole('group', { name: /^Picture / });
const picture = (person: Person, name = PICTURE.name) =>
  person.page.getByRole('group', { name: `Picture ${name}` });
const editor = ({ page }: Person) => page.getByRole('dialog', { name: /^Edit / });

async function open(person: Person, name?: string): Promise<void> {
  await picture(person, name).dblclick();
  await expect(editor(person).getByRole('toolbar', { name: 'What to change' })).toBeVisible();
}

async function mode({ page }: Person, name: 'Crop' | 'Adjust' | 'Draw' | 'Layers') {
  await page
    .getByRole('toolbar', { name: 'What to change' })
    .getByRole('button', { name, exact: true })
    .click();
}

async function save(person: Person): Promise<void> {
  await editor(person).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor(person)).toBeHidden();
}

/** The size of a picture on the board, and its colours at places from 0 to 1. */
async function pixels(
  person: Person,
  places: [number, number][],
  name?: string,
): Promise<{ size: [number, number]; colours: number[][] }> {
  return picture(person, name)
    .getByRole('img')
    .evaluate((image: HTMLImageElement, places) => {
      const canvas = document.createElement('canvas');
      const [w, h] = [image.naturalWidth, image.naturalHeight];
      Object.assign(canvas, { width: w, height: h });
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const colours = places.map(([x, y]) => [
        ...context.getImageData(Math.floor(x * w), Math.floor(y * h), 1, 1).data,
      ]);
      return { size: [w, h] as [number, number], colours };
    }, places);
}

/** Tells the colours apart, whatever compressing did to them. */
function near(colour: number[] | undefined, wanted: Colour, off = 6): void {
  for (const [part, value] of wanted.entries()) {
    expect(Math.abs((colour?.[part] ?? -99) - value), `${colour} is ${wanted}`).toBeLessThan(off);
  }
}

const size = (person: Person, name?: string) =>
  expect.poll(async () => (await pixels(person, [], name)).size);

/** Where the picture is on the page, which has to be shown whole. */
async function frameOf({ page }: Person) {
  const [left, right] = await Promise.all([
    page.getByRole('button', { name: /top left corner/ }).boundingBox(),
    page.getByRole('button', { name: /bottom right corner/ }).boundingBox(),
  ]);
  const [x, y] = [left!.x + left!.width / 2, left!.y + left!.height / 2];
  return {
    at: (across: number, down: number): [number, number] => [
      x + (right!.x + right!.width / 2 - x) * across,
      y + (right!.y + right!.height / 2 - y) * down,
    ],
  };
}

test('a cropped picture becomes the next version for everyone, and undo takes it back', async ({
  person,
}) => {
  const [ana, ben] = await together(person);
  await ana.addFiles(PICTURE);
  await expect(picture(ben).getByRole('img')).toBeVisible();
  const before = (await picture(ana).boundingBox())!;

  await open(ana);
  const frame = await frameOf(ana);
  await ana.drag(frame.at(1, 1), frame.at(0.5, 0.5));
  await expect(ana.page.getByLabel('Width')).toHaveValue(/^(199|200|201)$/);
  // What was cut off is kept, so the crop can be made larger again.
  await ana.drag(frame.at(0.5, 0.25), frame.at(1, 0.25));
  await expect(ana.page.getByLabel('Width')).toHaveValue('400');
  await editor(ana).getByRole('button', { name: 'Undo' }).click();
  await save(ana);

  await size(ben).toEqual([expect.closeTo(200, -0.5), expect.closeTo(150, -0.5)]);
  const { colours } = await pixels(ben, [
    [0.1, 0.1],
    [0.9, 0.9],
  ]);
  for (const colour of colours) near(colour, RED);
  await expect(ben.page.getByRole('button', { name: /^Version 2 of/ })).toBeAttached();

  // What is left is where it was on the board, and not enlarged.
  const after = (await picture(ana).boundingBox())!;
  expect(after.width).toBeCloseTo(before.width / 2, -1);
  expect(after.x).toBeCloseTo(before.x, -1);
  await ana.page.getByRole('button', { name: 'Undo' }).click();
  await size(ben).toEqual([400, 300]);
  expect((await picture(ana).boundingBox())!.width).toBeCloseTo(before.width, 0);
});

test('a picture is turned, straightened and resized with the keys alone', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles(PICTURE);
  await expect(picture(ana).getByRole('img')).toBeVisible();
  await picture(ana).focus();
  await ana.page.keyboard.press('Enter');
  const dialog = editor(ana);

  await dialog.getByRole('button', { name: 'Turn right' }).press('Enter');
  await expect(dialog.getByLabel('Width')).toHaveValue('300');
  await dialog.getByRole('button', { name: /bottom edge/ }).focus();
  for (let i = 0; i < 10; i += 1) await ana.page.keyboard.press('Shift+ArrowUp');
  await expect(dialog.getByLabel('Height')).toHaveValue('200');
  const dial = dialog.getByRole('slider', { name: 'Straighten' });
  await dial.press('ArrowRight');
  await expect(dial).not.toHaveAttribute('aria-valuenow', '0');
  await dial.press('Control+z');
  await expect(dial).toHaveAttribute('aria-valuenow', '0');
  await dialog.getByLabel('Width').fill('150');
  await dialog.getByLabel('Width').press('Enter');
  await expect(dialog.getByLabel('Height')).toHaveValue('100');
  await ana.page.keyboard.press('Control+s');
  await expect(dialog).toBeHidden();

  await size(ana).toEqual([150, 100]);
  // To the right: blue comes to the top left, and red to the top right.
  const { colours } = await pixels(ana, [
    [0.2, 0.5],
    [0.8, 0.5],
  ]);
  near(colours[0], BLUE);
  near(colours[1], RED);
});

/** Decides whether there is a graphics card. The browsers of tests only imitate one. */
async function graphicsCard(page: Page, there: boolean): Promise<void> {
  await page.addInitScript((there) => {
    const original = HTMLCanvasElement.prototype.getContext as (
      this: HTMLCanvasElement,
      kind: string,
      options?: object,
    ) => RenderingContext | null;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      kind: string,
      options?: object,
    ) {
      if (!kind.startsWith('webgl')) return original.call(this, kind, options);
      const { failIfMajorPerformanceCaveat: _, ...rest } = (options ??
        {}) as WebGLContextAttributes;
      if (there) document.documentElement.dataset.card = 'used';
      return there ? original.call(this, kind, rest) : null;
    } as typeof HTMLCanvasElement.prototype.getContext;
  }, there);
}

test('light and colour look the same with and without a graphics card', async ({ person }) => {
  const results = [];
  for (const name of ['Ana', 'Ben']) {
    const one = await person(name);
    const card = name === 'Ana';
    await graphicsCard(one.page, card);
    await one.startBoard();
    await one.addFiles(PICTURE);
    await open(one);
    await mode(one, 'Adjust');
    await one.page.getByRole('button', { name: 'Warm', exact: true }).click();
    await one.page.getByRole('slider', { name: 'Brightness' }).fill('40');
    await one.page.getByRole('slider', { name: 'Sharpness' }).fill('50');

    await save(one);
    await expect(one.page.locator('html[data-card]')).toHaveCount(card ? 1 : 0);
    await size(one).toEqual([400, 300]);
    const { colours } = await pixels(one, [
      [0.25, 0.25],
      [0.75, 0.25],
      [0.25, 0.75],
      [0.75, 0.75],
      [0.4975, 0.75],
    ]);
    results.push(colours);
  }
  const [card, none] = results;
  for (const [index, colour] of card!.entries()) near(none![index], colour as never as Colour, 4);
  const [red, green, blue] = card![3]!;
  expect(red! + green! + blue!, 'brighter').toBeGreaterThan(128 * 3 + 40);
  expect(red!, 'warmer').toBeGreaterThan(blue! + 10);
});

test('marks stay movable until the picture is saved', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles(PICTURE);
  await open(ana);
  const { at } = await frameOf(ana);
  const { page } = ana;
  await mode(ana, 'Draw');

  await page.keyboard.press('c');
  await ana.drag(at(0.1, 0.1), at(0.3, 0.3));
  // Moves the cover to the right by half of the picture.
  await page.keyboard.press('v');
  await ana.drag(at(0.2, 0.2), at(0.7, 0.2));
  const cover = page.getByRole('button', { name: /^Cover\. The arrow keys/ });
  // A corner does not jump to the pointer that takes hold of it beside its middle.
  const width = page.getByRole('slider', { name: 'Size' });
  const corner = at(0.8, 0.3);
  await ana.drag([corner[0] + 5, corner[1] + 5], [corner[0] + 5, corner[1] + 5]);
  const before = await width.inputValue();
  await ana.drag([corner[0] + 5, corner[1] + 5], at(0.9, 0.4));
  expect(Number(await width.inputValue())).toBeGreaterThan(Number(before));
  await page.keyboard.press('Control+z');
  await expect(width).toHaveValue(before);
  await expect(cover).toBeAttached();

  // Writes, and takes it away again.
  await page.keyboard.press('t');
  await page.mouse.click(...at(0.3, 0.8));
  await page.keyboard.type('Hello');
  await page.keyboard.press('Escape');
  await expect(editor(ana), 'only stops writing').toBeVisible();
  const text = page.getByRole('button', { name: /Hello.*The arrow keys/ });
  await text.focus();
  await page.keyboard.press('Delete');
  await expect(text).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(text).toBeAttached();
  await page.keyboard.press('Control+Shift+z');
  await expect(text).toBeHidden();

  // Adds something without a pointer.
  await page.keyboard.press('o');
  await page.getByRole('group', { name: /^Picture quarters.png\. Enter/ }).press('Enter');
  await expect(page.getByRole('button', { name: /^Ellipse\. The arrow keys/ })).toBeAttached();
  await page.keyboard.press('Backspace');
  await save(ana);

  const { colours } = await pixels(ana, [
    [0.2, 0.2],
    [0.7, 0.2],
    [0.95, 0.2],
    [0.3, 0.8],
  ]);
  near(colours[0], RED);
  expect(Math.max(...colours[1]!.slice(0, 3)), 'nothing shows through').toBeLessThan(40);
  near(colours[2], GREEN);
  near(colours[3], BLUE);
});

test('another picture is laid on top, and the result can be a new picture', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles(PICTURE);
  await open(ana);
  const { page } = ana;
  await mode(ana, 'Layers');
  await page.getByLabel('Pictures to lay on this one').setInputFiles({
    name: 'grey.png',
    mimeType: 'image/png',
    buffer: png(200, 200),
  });
  const layer = page.getByRole('button', { name: /^grey\.png\. The arrow keys/ });
  await expect(layer).toBeAttached();
  await page.getByRole('slider', { name: 'Opacity' }).fill('50');
  await page.getByRole('button', { name: 'Ways to save' }).click();
  await page.getByRole('button', { name: /^As a new picture/ }).click();
  await expect(editor(ana)).toBeHidden();

  const name = 'quarters (edited).png';
  await expect(pictures(ben)).toHaveCount(2);
  await size(ben, name).toEqual([400, 300]);
  const { colours } = await pixels(
    ben,
    [
      [0.45, 0.45],
      [0.02, 0.02],
    ],
    name,
  );
  near(colours[0], [(220 + 90) / 2, (40 + 90) / 2, (40 + 90) / 2, 255]);
  near(colours[1], RED);
  // They lie beside each other.
  const [first, second] = [
    await picture(ana).boundingBox(),
    await picture(ana, name).boundingBox(),
  ];
  expect(second!.x).toBeGreaterThan(first!.x + first!.width);
});

test('changes are not lost by leaving, or by what others do meanwhile', async ({ person }) => {
  const [ana, ben] = await together(person);
  const { page } = ana;
  await ana.addFiles(PICTURE);
  await expect(picture(ben).getByRole('img')).toBeVisible();

  // Without changes nothing is asked.
  await open(ana);
  await page.keyboard.press('Escape');
  await expect(editor(ana)).toBeHidden();

  await open(ana);
  await page.getByRole('button', { name: 'Turn right' }).click();
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press('Escape');
    const question = page.getByRole('dialog', { name: 'Save your changes?' });
    await expect(question).toBeVisible();
    // By the button, and by the key.
    if (i === 0) await question.getByRole('button', { name: 'Go on editing' }).click();
    else await page.keyboard.press('Escape');
    await expect(question).toBeHidden();
    await expect(editor(ana)).toBeVisible();
  }

  // A newer version of someone else.
  await picture(ben).click();
  await ben.page.getByLabel(/^File for a new version of/).setInputFiles({
    name: 'from Ben.png',
    mimeType: 'image/png',
    buffer: png(80, 60),
  });
  await expect(page.getByText('Ben added a newer version')).toBeVisible();
  await editor(ana).getByRole('button', { name: 'Save', exact: true }).click();
  const question = page.getByRole('dialog', { name: 'There is a newer version' });
  await question.getByRole('button', { name: 'Save as the next version' }).click();
  await expect(editor(ana)).toBeHidden();
  await size(ben).toEqual([300, 400]);
  await expect(ben.page.getByRole('button', { name: '3 versions' })).toBeVisible();

  // Someone deletes it.
  await open(ana);
  await page.getByRole('button', { name: 'Turn left' }).click();
  await ben.page.keyboard.press('Delete');
  await expect(page.getByText('Someone deleted this picture')).toBeVisible();
  await editor(ana).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor(ana)).toBeHidden();
  await size(ben, 'quarters (edited).png').toEqual([400, 300]);
});

/** Puts the note into a JPEG that it was taken with the camera on its side. */
function onItsSide(jpeg: Buffer): Buffer {
  const exif = Buffer.from(
    'ffe100224578696600004d4d002a00000008000101120003000000010006000000000000',
    'hex',
  );
  return Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
}

test('photos are edited the way they are seen, and stay photos', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  const jpeg = await ana.page.evaluate(
    (url) => {
      const image = new Image();
      image.src = url;
      return image.decode().then(() => {
        const canvas = document.createElement('canvas');
        Object.assign(canvas, { width: 400, height: 300 });
        canvas.getContext('2d')!.drawImage(image, 0, 0);
        return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
      });
    },
    `data:image/png;base64,${PICTURE.buffer.toString('base64')}`,
  );
  await ana.addFiles({
    name: 'photo.jpg',
    mimeType: 'image/jpeg',
    buffer: onItsSide(Buffer.from(jpeg, 'base64')),
  });
  await size(ana, 'photo.jpg').toEqual([300, 400]);
  await open(ana, 'photo.jpg');
  await expect(ana.page.getByLabel('Width')).toHaveValue('300');
  await ana.page.getByRole('button', { name: 'Mirror', exact: false }).first().click();
  await save(ana);

  await expect(ana.page.getByRole('button', { name: '2 versions' })).toBeVisible();
  await size(ana, 'photo.jpg').toEqual([300, 400]);
  const { colours } = await pixels(
    ana,
    [
      [0.25, 0.25],
      [0.75, 0.25],
    ],
    'photo.jpg',
  );
  // Seen on its side it has blue and red above, and now the other way round.
  near(colours[0], RED, 12);
  near(colours[1], BLUE, 12);
});

/** Four frames of one pixel each. */
const MOVING = Buffer.concat([
  Buffer.from('47494638396101000100800000000000ffffff', 'hex'),
  ...Array.from({ length: 4 }, () =>
    Buffer.from('21f904000a0000002c0000000001000100000202440100', 'hex'),
  ),
  Buffer.from([0x3b]),
]);

test('people know before editing when a picture will be of another kind', async ({ person }) => {
  const ana = await person('Ana');
  const { page } = ana;
  await ana.startBoard();
  await ana.addFiles({ name: 'moving.gif', mimeType: 'image/gif', buffer: MOVING });
  await picture(ana, 'moving.gif').dblclick();
  await expect(page.getByRole('heading', { name: 'This picture moves' })).toBeVisible();
  await page.getByRole('button', { name: 'Leave it as it is' }).click();
  await expect(editor(ana)).toBeHidden();
  await page.keyboard.press('Delete');

  await ana.addFiles({
    name: 'logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="20" height="20" fill="#dc2828"/></svg>',
    ),
  });
  await picture(ana, 'logo.svg').dblclick();
  await page.getByRole('button', { name: 'Edit it as pixels' }).click();
  await page.getByRole('button', { name: 'Turn right' }).click();
  await save(ana);
  await size(ana, 'logo.png').toEqual([1000, 2000]);
  const { colours } = await pixels(
    ana,
    [
      [0.5, 0.25],
      [0.5, 0.75],
    ],
    'logo.png',
  );
  near(colours[0], RED);
  expect(colours[1]![3], 'still transparent').toBe(0);
});

test('editing works in Firefox and at the width of a phone', async ({ person }) => {
  const ana = await person('Ana', { firefox: true });
  const { page } = ana;
  await ana.startBoard();
  await ana.addFiles(PICTURE);
  await expect(picture(ana).getByRole('img')).toBeVisible();
  await open(ana);
  await page.setViewportSize({ width: 390, height: 780 });
  const right = page.getByRole('button', { name: /right edge/ });
  await expect.poll(async () => (await right.boundingBox())!.x).toBeLessThan(390);
  const { at } = await frameOf(ana);
  await ana.drag(at(1, 0.5), at(0.5, 0.5));
  await mode(ana, 'Adjust');
  await page.getByRole('button', { name: 'Grey', exact: true }).click();
  const [bar, tray] = [
    await page.getByRole('toolbar', { name: 'What to change' }).boundingBox(),
    await page.getByRole('region', { name: 'Light and colour' }).boundingBox(),
  ];
  expect(tray!.y + tray!.height).toBeLessThanOrEqual(bar!.y);
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(780);
  await save(ana);
  await size(ana).toEqual([expect.closeTo(200, -1), 300]);
  const { colours } = await pixels(ana, [[0.5, 0.25]]);
  const [red, green, blue] = colours[0]!;
  expect(Math.max(red!, green!, blue!) - Math.min(red!, green!, blue!)).toBeLessThan(4);
});
