import { expect, test, together } from './people';

test('two people write in the same note at the same time', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.mouse.dblclick(500, 350);
  await ana.page.keyboard.type('middle');
  await ana.page.keyboard.press('Escape');

  await expect(ben.page.getByText('middle')).toBeVisible();
  await ben.page.mouse.dblclick(500, 350);
  await ana.page.mouse.dblclick(500, 350);
  await expect(ben.page.getByRole('textbox', { name: 'Note text' })).toBeFocused();
  await expect(ana.page.getByRole('textbox', { name: 'Note text' })).toBeFocused();
  await ana.page.keyboard.press('Control+Home');
  await Promise.all([
    ana.page.keyboard.type('start of the note ', { delay: 20 }),
    ben.page.keyboard.type(' end of the note', { delay: 20 }),
  ]);

  for (const { page } of [ana, ben]) {
    await expect(page.locator('.cm-content')).toContainText('start of the note');
    await expect(page.locator('.cm-content')).toContainText('middle');
    await expect(page.locator('.cm-content')).toContainText('end of the note');
  }
  // Ben sees Ana's text cursor, labelled with her name.
  await expect(ben.page.locator('.cm-ySelectionInfo')).toHaveText('Ana');
  for (const { page } of [ana, ben]) await page.keyboard.press('Escape');
  const text = 'start of the note middle end of the note';
  await expect(ana.page.getByRole('group', { name: `Note: ${text}` })).toBeVisible();
  await expect(ben.page.getByRole('group', { name: `Note: ${text}` })).toBeVisible();
});

test('undo while writing puts the text cursor back as well', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.mouse.dblclick(500, 350);
  await ana.page.keyboard.type('one three');
  // Changes soon after each other are undone together.
  await ana.page.waitForTimeout(700);
  for (let i = 0; i < 5; i += 1) await ana.page.keyboard.press('ArrowLeft');
  await ana.page.keyboard.type('and ');
  await expect(ben.page.getByRole('group', { name: 'Note: one and three' })).toBeVisible();
  await ana.page.keyboard.press('Control+z');
  await expect(ben.page.getByRole('group', { name: 'Note: one three' })).toBeVisible();
  await ana.page.keyboard.type('two ');
  await expect(ben.page.getByRole('group', { name: 'Note: one two three' })).toBeVisible();
});

test('undo takes back a whole drag, also after a pause in the middle', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  const { mouse, keyboard } = ana.page;
  await mouse.dblclick(400, 300);
  await keyboard.type('box');
  await keyboard.press('Escape');
  const note = ana.page.getByRole('group', { name: 'Note: box' });
  const corner = ana.page.locator('[data-corner=se]');
  const box = async () => (await note.boundingBox())!;
  const start = await box();
  /** Longer than what Yjs counts as one change. */
  const pause = () => ana.page.waitForTimeout(700);
  const isAt = (x: number, width = start.width) =>
    expect
      .poll(async () => {
        const now = await box();
        return [Math.round(now.x - start.x), Math.round(now.width - width)];
      })
      .toEqual([x, 0]);

  const drag = async (from: [number, number]) => {
    await mouse.move(...from);
    await mouse.down();
    await mouse.move(from[0] + 40, from[1], { steps: 4 });
    await pause();
    await mouse.move(from[0] + 100, from[1], { steps: 4 });
  };
  await drag([400, 300]);
  await mouse.up();
  await isAt(100);
  const grip = (await corner.boundingBox())!;
  await drag([grip.x + 13, grip.y + 13]);
  await mouse.up();
  await isAt(100, start.width + 100);
  // A key that is held repeats after a moment.
  await keyboard.down('ArrowRight');
  await pause();
  await keyboard.down('ArrowRight');
  await keyboard.up('ArrowRight');
  await isAt(116, start.width + 100);

  await keyboard.press('Control+z');
  await isAt(100, start.width + 100);
  await keyboard.press('Control+z');
  await isAt(100);
  await keyboard.press('Control+z');
  await isAt(0);

  // The browser takes the pointer away, so nobody hears that it went up.
  await drag([400, 300]);
  await isAt(100);
  await ana.board.evaluate((stage) => {
    for (let id = 0; id < 100; id += 1) {
      if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
    }
  });
  await mouse.move(600, 500, { steps: 4 });
  await mouse.up();
  await isAt(100);
  await keyboard.press('Control+z');
  await isAt(0);
});

test('drawing appears for others while it is being drawn', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.keyboard.press('p');
  await ana.page.mouse.move(400, 300);
  await ana.page.mouse.down();
  await ana.page.mouse.move(600, 420, { steps: 15 });
  await expect(ben.page.locator('.overlay path')).toHaveCount(1);
  await expect(ben.page.getByRole('group', { name: 'Drawing' })).toHaveCount(0);
  await ana.page.mouse.up();
  await expect(ben.page.getByRole('group', { name: 'Drawing' })).toHaveCount(1);
  await expect(ben.page.locator('.overlay path')).toHaveCount(0);

  await ana.page.getByRole('button', { name: 'Arrow' }).click();
  await ana.drag([700, 300], [820, 380]);
  await expect(ben.page.getByRole('group', { name: 'Arrow' })).toHaveCount(1);

  // Ben erases Ana's stroke by crossing it.
  await ben.page.keyboard.press('e');
  await ben.drag([460, 420], [540, 300], 30);
  await expect(ana.page.getByRole('group', { name: 'Drawing' })).toHaveCount(0);
  await expect(ana.page.getByRole('group', { name: 'Arrow' })).toHaveCount(1);
});

test('items can be moved, resized, undone and deleted', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.mouse.dblclick(400, 300);
  await ana.page.keyboard.type('box');
  await ana.page.keyboard.press('Escape');
  const mine = ana.page.getByRole('group', { name: 'Note: box' });
  const theirs = ben.page.getByRole('group', { name: 'Note: box' });
  const box = async () => (await theirs.boundingBox())!;
  await expect(theirs).toBeVisible();
  const before = await box();

  await ana.drag([400, 300], [500, 360]);
  await expect.poll(async () => (await box()).x).toBeCloseTo(before.x + 100, 0);
  await expect.poll(async () => (await box()).y).toBeCloseTo(before.y + 60, 0);

  const corner = (await ana.page.locator('[data-corner=se]').boundingBox())!;
  const grip: [number, number] = [corner.x + 13, corner.y + 13];
  await ana.drag(grip, [grip[0] + 80, grip[1] + 40]);
  await expect.poll(async () => (await box()).width).toBeCloseTo(before.width + 80, 0);

  await ana.page.keyboard.press('Control+z');
  await expect.poll(async () => (await box()).width).toBeCloseTo(before.width, 0);
  await ana.page.keyboard.press('Control+z');
  await expect.poll(async () => (await box()).x).toBeCloseTo(before.x, 0);

  await mine.click();
  await ana.page.keyboard.press('Delete');
  await expect(theirs).toHaveCount(0);
});

test('the board works from the keyboard', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.mouse.dblclick(400, 300);
  await ana.page.keyboard.type('one');
  await ana.page.keyboard.press('Escape');
  const note = ana.page.getByRole('group', { name: 'Note: one' });
  await expect(note).toBeFocused();
  const before = (await note.boundingBox())!;
  await ana.page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await note.boundingBox())!.x).toBeCloseTo(before.x + 8, 0);
  await ana.page.keyboard.press('Enter');
  await ana.page.keyboard.type(' two');
  await ana.page.keyboard.press('Escape');
  await expect(ana.page.getByRole('group', { name: 'Note: one two' })).toBeVisible();
});

test('cursors line up on the board however people are zoomed', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.mouse.dblclick(400, 300);
  await ana.page.keyboard.type('target');
  await ana.page.keyboard.press('Escape');
  const note = ben.page.getByRole('group', { name: 'Note: target' });
  await expect(note).toBeVisible();
  await ben.page.getByRole('button', { name: 'Zoom in' }).click();
  await ben.page.getByRole('button', { name: 'Zoom in' }).click();

  const onAna = (await ana.page.getByRole('group', { name: 'Note: target' }).boundingBox())!;
  await ana.page.mouse.move(onAna.x, onAna.y);
  await expect
    .poll(async () => {
      const box = (await note.boundingBox())!;
      const tip = (await ben.page.locator('.cursor').boundingBox())!;
      return Math.hypot(tip.x + 2 - box.x, tip.y + 2 - box.y);
    })
    .toBeLessThan(3);

  await ben.follow(ana).click();
  await expect.poll(async () => (await note.boundingBox())!.width).toBeCloseTo(onAna.width, 0);
});
