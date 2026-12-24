import { expect, test, together, type Person } from './people';

async function drawArea(
  person: Person,
  title: string,
  from: [number, number],
  to: [number, number],
) {
  const { keyboard } = person.page;
  await keyboard.press('f');
  await person.drag(from, to);
  await keyboard.type(title);
  await keyboard.press('Enter');
  await keyboard.press('Escape');
}

const threeAreas = async (ana: Person) => {
  await drawArea(ana, 'Moodboard', [100, 150], [500, 350]);
  await drawArea(ana, 'Level 2', [600, 150], [800, 600]);
  await drawArea(ana, 'Wiring', [900, 150], [1200, 400]);
};

const controls = ({ page }: Person) => page.getByRole('toolbar', { name: 'Presenting' });
const area = ({ page }: Person, title: string) =>
  page.getByRole('group', { name: `Area ${title}`, exact: true });

/** Whether all of an area is in the window, clear of the toolbars, and large. */
const filled = (person: Person, title: string) => async () => {
  // What is far off screen is not drawn.
  const drawn = (await area(person, title).count()) > 0;
  const box = drawn ? await area(person, title).boundingBox() : null;
  if (!box) return 'not there';
  return person.page.evaluate(({ x, y, width, height }) => {
    const [w, h] = [innerWidth, innerHeight];
    const near = (a: number, b: number) => a > b - 1;
    let [top, bottom] = [0, h];
    for (const panel of document.querySelectorAll<HTMLElement>('[data-panel]')) {
      const rect = panel.getBoundingClientRect();
      if (rect.height === 0) continue;
      if (panel.dataset.panel === 'top') top = Math.max(top, rect.bottom);
      else bottom = Math.min(bottom, rect.top);
    }
    const inside = near(x, 0) && near(y, top) && near(w, x + width) && near(bottom, y + height);
    if (!inside) return `cut off at ${[x, y, width, height].map(Math.round).join(' ')}`;
    const large = width > w * 0.8 || height > (bottom - top) * 0.7;
    return large ? 'filled' : `small at ${Math.round(width)} by ${Math.round(height)}`;
  }, box);
};

async function start({ page }: Person) {
  await page.getByRole('button', { name: 'Present this board' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
}

test('everyone who follows sees the whole area in a window of any size', async ({ person }) => {
  const [ana, ben] = await together(person);
  await threeAreas(ana);
  await expect(area(ben, 'Wiring')).toHaveCount(1);
  await ben.page.setViewportSize({ width: 390, height: 780 });
  await start(ana);
  await expect(controls(ana)).toContainText('1 of 3');
  await expect(controls(ana)).toContainText('Nobody is following');
  await expect.poll(filled(ana, 'Moodboard')).toBe('filled');

  const invitation = ben.page.getByRole('status').filter({ hasText: 'Ana is presenting' });
  await invitation.getByRole('button', { name: 'Follow' }).click();
  await expect(controls(ana)).toContainText('Ben is following');
  await expect.poll(filled(ben, 'Moodboard')).toBe('filled');

  await ana.page.keyboard.press('ArrowRight');
  await expect(controls(ana)).toContainText('2 of 3');
  await expect.poll(filled(ana, 'Level 2')).toBe('filled');
  await expect.poll(filled(ben, 'Level 2')).toBe('filled');
  await ana.page.mouse.click(640, 300);
  await expect.poll(filled(ben, 'Wiring')).toBe('filled');
  // A change of the window, or of the area, changes what is needed to show it all.
  await ben.page.setViewportSize({ width: 900, height: 420 });
  await expect.poll(filled(ben, 'Wiring')).toBe('filled');

  // Ben goes his own way, and comes back.
  await ben.page.mouse.move(450, 200);
  await ben.page.mouse.wheel(0, 300);
  await expect(controls(ana)).toContainText('Nobody is following');
  await ana.page.keyboard.press('Home');
  await expect.poll(filled(ana, 'Moodboard')).toBe('filled');
  await expect(ben.page.getByText('Following Ana')).toHaveCount(0);
  await invitation.getByRole('button', { name: 'Follow' }).click();
  await expect.poll(filled(ben, 'Moodboard')).toBe('filled');

  // A click where the hidden controls are goes on, instead of pressing one unseen.
  const stop = (await controls(ana)
    .getByRole('button', { name: 'Stop presenting' })
    .boundingBox())!;
  await expect(controls(ana)).toHaveCSS('opacity', '0');
  await ana.page.evaluate(
    ([x, y]) => {
      const target = document.elementFromPoint(x!, y!)!;
      if (target.closest('[role=toolbar]')) throw new Error('The controls are in the way');
    },
    [stop.x + stop.width / 2, stop.y + stop.height / 2],
  );

  await ana.page.keyboard.press('Escape');
  await expect(controls(ana)).toHaveCount(0);
  await expect(ana.page.getByRole('toolbar', { name: 'Tools' })).toBeVisible();
  await expect(ben.page.getByText('Ana has finished presenting')).toBeVisible();
  await expect(ben.page.getByText('Following Ana')).toHaveCount(0);
});

test('looking closer is shown to followers, and so is the pointer', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ben.page.setViewportSize({ width: 700, height: 700 });
  await threeAreas(ana);
  await start(ana);
  await ben.page.getByRole('button', { name: 'Follow', exact: true }).click();
  await expect.poll(filled(ben, 'Moodboard')).toBe('filled');
  await expect.poll(filled(ana, 'Moodboard')).toBe('filled');

  await ana.page.mouse.move(300, 300);
  await ana.page.keyboard.press('l');
  await expect(ben.page.locator('.cursor .laser-dot')).toBeVisible();
  await expect(ana.page.locator('.laser-dot')).toBeVisible();

  const width = async () => (await area(ben, 'Moodboard').boundingBox())!.width;
  const before = await width();
  await ana.page.keyboard.press('+');
  await ana.page.keyboard.press('+');
  await expect.poll(width).toBeGreaterThan(before * 1.3);
  await controls(ana)
    .getByRole('button', { name: /Show all of it/ })
    .click();
  await expect.poll(filled(ben, 'Moodboard')).toBe('filled');

  // Someone deletes what is on show, and it goes on with the next one.
  await ben.page.mouse.wheel(0, 10);
  await ben.page.locator('.tab', { hasText: 'Moodboard' }).click();
  await ben.page.keyboard.press('Delete');
  await expect(controls(ana)).toContainText('1 of 2');
  await expect.poll(filled(ana, 'Level 2')).toBe('filled');
});

test('areas are put in order, and presented without moving pictures', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.page.emulateMedia({ reducedMotion: 'reduce' });
  await threeAreas(ana);
  await expect(area(ben, 'Wiring')).toHaveCount(1);

  await ana.page.getByRole('button', { name: 'Present this board' }).click();
  await ana.page.getByRole('button', { name: 'Move Wiring up' }).click();
  await expect(ana.page.getByRole('button', { name: 'Move Wiring up' })).toBeFocused();
  await ana.page.keyboard.press('Enter');
  await expect(ana.page.getByRole('dialog').getByRole('listitem')).toHaveText([
    /Wiring/,
    /Moodboard/,
    /Level 2/,
  ]);
  await ben.page.getByRole('button', { name: 'Present this board' }).click();
  await expect(ben.page.getByRole('dialog').getByRole('listitem').first()).toHaveText(/Wiring/);

  await ana.page.getByLabel('Invite the other person here to follow').uncheck();
  await ana.page.getByRole('button', { name: 'Start with Moodboard' }).click();
  await expect(controls(ana)).toContainText('2 of 3');
  await ana.page.keyboard.press(' ');
  // There at once.
  expect(await filled(ana, 'Level 2')()).toBe('filled');
  await expect(ben.page.getByText('Ana is presenting')).toHaveCount(0);
  await controls(ana).getByRole('button', { name: 'Stop presenting' }).click();
  await expect(controls(ana)).toHaveCount(0);
});

test('comments stay out of a presentation, and do not end it', async ({ person }) => {
  const [ana, ben] = await together(person);
  await threeAreas(ana);
  await ana.page.keyboard.press('c');
  await ana.page.mouse.click(300, 250);
  await ana.page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Greener?');
  await ana.page.keyboard.press('Enter');
  const pins = ({ page }: Person) =>
    page.getByRole('group', { name: 'Comments on the board' }).getByRole('button');
  await expect(pins(ben)).toHaveCount(1);

  await start(ana);
  await expect(pins(ana)).toHaveCount(0);
  await ana.page.keyboard.press('End');
  await expect.poll(filled(ana, 'Wiring')).toBe('filled');
  await pins(ben).click();
  await ben.page.getByRole('button', { name: 'Show everyone' }).click();
  // Ana is asked once she is done, and until then keeps showing what she shows.
  await ana.page.waitForTimeout(500);
  expect(await filled(ana, 'Wiring')()).toBe('filled');
  await ana.page.keyboard.press('Escape');
  await expect(ana.page.getByText('Ben is showing everyone a comment')).toBeVisible();
  await expect(pins(ana)).toHaveCount(1);
});
