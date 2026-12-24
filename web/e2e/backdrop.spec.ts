import { expect, test, type Person } from './people';

const settings = (person: Person) => person.page.getByRole('button', { name: 'Board settings' });
const shown = (person: Person, name: string) =>
  expect(person.board.locator(`.backdrop.${name}`)).toHaveCount(1);

test('a chosen background reaches everyone and is kept', async ({ person }) => {
  const [ana, ben] = [await person('Ana'), await person('Ben')];
  await ana.startBoard();
  await ben.join(await ana.inviteLink());
  await ana.sees(ben);

  await settings(ana).click();
  await expect(ana.page.getByRole('radio', { name: 'Mist' })).toBeChecked();
  await ana.page.getByRole('radio', { name: 'Mist' }).press('ArrowRight');
  await expect(ana.page.getByRole('radio', { name: 'Contours' })).toBeChecked();
  await ana.page.getByRole('button', { name: 'Save changes' }).click();
  await shown(ana, 'contours');
  await shown(ben, 'contours');

  // Cancelling changes nothing.
  await settings(ben).click();
  await ben.page.getByText('Grid', { exact: true }).click();
  await ben.page.getByRole('button', { name: 'Cancel' }).click();
  await shown(ben, 'contours');

  // Someone else's choice is not overwritten by saving other settings.
  await settings(ben).click();
  await settings(ana).click();
  await ana.page.getByText('Grid', { exact: true }).click();
  await ana.page.getByRole('button', { name: 'Save changes' }).click();
  await shown(ben, 'grid');
  await ben.page.getByRole('button', { name: 'Save changes' }).click();
  await expect(ben.page.getByRole('dialog')).toHaveCount(0);
  await shown(ben, 'grid');
  await shown(ana, 'grid');
});

test('a pattern is drawn, and again in the colours of a new theme', async ({ person }) => {
  const ana = await person('Ana');
  await ana.page.emulateMedia({ colorScheme: 'light' });
  await ana.startBoard();
  await settings(ana).click();
  await ana.page.getByText('Grid', { exact: true }).click();
  await ana.page.getByRole('button', { name: 'Save changes' }).click();
  await shown(ana, 'grid');

  /** From 0 for black to 255 for white, or null when nothing is drawn. */
  const ink = () =>
    ana.board.locator('.backdrop canvas').evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      for (let at = 0; at < data.length; at += 4) {
        if (data[at + 3]! > 200) return (data[at]! + data[at + 1]! + data[at + 2]!) / 3;
      }
      return null;
    });
  await expect.poll(ink).toBeGreaterThan(140);
  await ana.page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(ink).toBeLessThan(110);
  await settings(ana).click();
  await ana.page.getByText('Light', { exact: true }).click();
  await expect.poll(ink).toBeGreaterThan(140);
});

test('moving backgrounds move, unless someone wants them still', async ({ person }) => {
  const ana = await person('Ana');
  const picture = () =>
    ana.board
      .locator('.backdrop canvas')
      .evaluate((element) => (element as HTMLCanvasElement).toDataURL());
  const moves = async () => {
    const before = await picture();
    await ana.page.waitForTimeout(400);
    return (await picture()) !== before;
  };
  const motion = ana.page.getByRole('checkbox', { name: 'Let backgrounds move on my screen' });
  const save = () => ana.page.getByRole('button', { name: 'Save changes' }).click();

  await ana.startBoard();
  for (const name of ['Aurora', 'Embers', 'Tides', 'Ripples']) {
    await settings(ana).click();
    await ana.page.getByText(name, { exact: true }).click();
    await save();
    await shown(ana, name.toLowerCase());
    expect(await moves(), name).toBe(true);
  }

  // Cancelling leaves it moving; saving keeps it still, also after a reload.
  await settings(ana).click();
  await motion.uncheck();
  await ana.page.getByRole('button', { name: 'Cancel' }).click();
  expect(await moves()).toBe(true);
  await settings(ana).click();
  await motion.uncheck();
  await save();
  expect(await moves()).toBe(false);
  await ana.page.reload();
  await shown(ana, 'ripples');
  expect(await moves()).toBe(false);
});

test('backgrounds are still for people whose system asks for less motion', async ({ person }) => {
  const ana = await person('Ana');
  await ana.page.emulateMedia({ reducedMotion: 'reduce' });
  await ana.startBoard();
  await settings(ana).click();
  const motion = ana.page.getByRole('checkbox', { name: 'Let backgrounds move on my screen' });
  await expect(motion).not.toBeChecked();
  await motion.check();
  await expect(motion).toBeChecked();
});
