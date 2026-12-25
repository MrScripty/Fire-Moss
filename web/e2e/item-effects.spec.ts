import type { Page } from '@playwright/test';
import { png } from './files';
import { expect, test, together, type Person } from './people';

/** What is only a picture of something that is gone. */
const pictures = ({ page }: Person) => page.locator('main [inert][aria-hidden]');
const items = ({ page }: Person) => page.locator('.item[data-item]');
const picture = (name: string) => ({ name, mimeType: 'image/png', buffer: png(160, 120) });

/** Counts what moves in the page, because it is over before a test could look. */
async function watch({ page }: Person): Promise<() => Promise<{ moved: number; left: number }>> {
  await page.evaluate(() => {
    const seen = { moved: 0, left: 0 };
    Object.assign(window, { seen });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      seen.moved += 1;
      return animate.apply(this, args);
    };
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes) {
        for (const node of addedNodes) {
          if (!(node instanceof HTMLElement) || !node.inert) continue;
          seen.left += 1;
          const inside = [node, ...node.querySelectorAll<HTMLElement>('*')];
          if (inside.some((element) => element.dataset.item)) throw new Error('Found as an item');
          const media = inside.filter((element) => element instanceof HTMLMediaElement);
          if (media.some((element) => !element.paused)) throw new Error('Still playing');
        }
      }
    }).observe(document.querySelector('main .world')!, { childList: true });
  });
  return () =>
    page.evaluate(() => ({
      ...(window as unknown as { seen: { moved: number; left: number } }).seen,
    }));
}

async function writeNote({ page }: Person, x: number, y: number, text: string): Promise<void> {
  await page.mouse.dblclick(x, y);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

/** Nothing counts as new until a while after someone came. */
const settle = (page: Page) => page.waitForTimeout(3200);

test('items come and go with an animation, for everyone', async ({ person }) => {
  const [ana, ben] = await together(person);
  await settle(ben.page);
  const seen = [await watch(ana), await watch(ben)];
  await writeNote(ana, 500, 300, 'moss');
  await expect(ben.page.getByRole('group', { name: 'Note: moss' })).toBeVisible();
  for (const look of seen) expect((await look()).moved).toBeGreaterThan(0);

  await ana.page.mouse.click(500, 300);
  await ana.page.keyboard.press('Delete');
  for (const someone of [ana, ben]) await expect(items(someone)).toHaveCount(0);
  await expect.poll(async () => (await seen[1]!()).left).toBe(1);
  expect((await seen[0]!()).left).toBe(1);
  // What lingers does not stay, and nothing covers the board.
  for (const someone of [ana, ben]) await expect(pictures(someone)).toHaveCount(0);
  await expect(ana.page.locator('main > canvas')).toHaveJSProperty('width', 0);

  await ana.page.keyboard.press('Control+z');
  await expect(ben.page.getByRole('group', { name: 'Note: moss' })).toBeVisible();
  await expect(items(ana)).toHaveCount(1);
});

test('nothing gets in the way of what people do meanwhile', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  const { page } = ana;
  await writeNote(ana, 500, 300, 'under');
  await writeNote(ana, 500, 550, 'over');
  await ana.drag([500, 550], [520, 300]);
  const place = await page.getByRole('group', { name: 'Note: over' }).boundingBox();
  const seen = await watch(ana);
  const sizes = await page.evaluate(async () => {
    const press = (key: string, ctrlKey = false) =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true }));
    press('Delete');
    await new Promise(requestAnimationFrame);
    press('z', true);
    const found = [];
    for (let frame = 0; frame < 8; frame += 1) {
      await new Promise(requestAnimationFrame);
      const item = document.querySelector('.item[aria-label="Note: over"]')!;
      const { x, y, width, height } = item.getBoundingClientRect();
      found.push({ x, y, width, height });
    }
    return found;
  });
  // It burned and came back, and what is measured was right all along.
  expect(await seen()).toEqual({ moved: expect.any(Number), left: 1 });
  expect((await seen()).moved).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toEqual(place);

  // The note below can be used while the one above it still burns.
  await page.mouse.click(500, 300);
  const hit = await page.evaluate(async () => {
    const press = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true });
    document.body.dispatchEvent(press);
    await new Promise(requestAnimationFrame);
    const lingers = document.querySelectorAll('main [inert][aria-hidden]').length;
    const under = document.elementFromPoint(500, 300)?.closest('[data-item]');
    return {
      lingers,
      under: under?.getAttribute('aria-label'),
      focus: document.activeElement?.tagName,
    };
  });
  expect(hit).toEqual({ lingers: 1, under: 'Note: under', focus: 'BODY' });
});

test('what comes back while someone connects leaves nothing of its end', async ({ person }) => {
  const [ana, ben] = await together(person);
  await writeNote(ana, 500, 300, 'moss');
  await expect(ben.board.getByText('moss')).toBeVisible();
  await settle(ben.page);
  await ben.page.evaluate(() => {
    // It burns until someone looks, and whoever comes has only just come.
    const now = performance.now();
    performance.now = () => now;
    window.requestAnimationFrame = () => 0;
  });
  await ana.page.mouse.click(500, 300);
  await ana.page.keyboard.press('Delete');
  await expect(pictures(ben)).toHaveCount(1);
  const cleo = await person('Cleo');
  await cleo.join(await ana.inviteLink());
  await expect(ben.page.getByRole('list', { name: 'People here' })).toContainText('C');
  await ana.page.keyboard.press('Control+z');
  await expect(items(ben)).toHaveCount(1);
  await expect(ben.board.getByText('moss')).toHaveCount(1);
});

test('what was drawn there, came with the board or scrolls by is simply there', async ({
  person,
}) => {
  const [ana, ben] = await together(person);
  await settle(ben.page);
  const seen = [await watch(ana), await watch(ben)];
  await ana.page.keyboard.press('p');
  // Slowly, so that others see it being drawn.
  await ana.page.mouse.move(300, 300);
  await ana.page.mouse.down();
  for (let x = 300; x <= 600; x += 30) {
    await ana.page.mouse.move(x, 300 + (x % 60));
    await ana.page.waitForTimeout(20);
  }
  await ana.page.mouse.up();
  await ana.page.keyboard.press('r');
  await ana.drag([300, 400], [500, 500]);
  await expect(items(ben)).toHaveCount(2);
  expect(await seen[0]!()).toEqual({ moved: 0, left: 0 });

  // Out of sight and back.
  await ana.page.keyboard.press('Escape');
  for (const by of [3000, -3000]) {
    await ana.page.mouse.wheel(0, by);
    await expect(items(ana)).toHaveCount(by > 0 ? 0 : 2);
  }
  expect(await seen[0]!()).toEqual({ moved: 0, left: 0 });

  const cleo = await person('Cleo');
  await cleo.page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.closest('.item')) document.documentElement.dataset.moved = 'yes';
      return animate.apply(this, args);
    };
  });
  await cleo.join(await ana.inviteLink());
  await expect(items(cleo)).toHaveCount(2);
  await expect(cleo.page.locator('html')).not.toHaveAttribute('data-moved');
});

test('files go into a gallery and come out, and are not deleted for the eye', async ({
  person,
}) => {
  const ana = await person('Ana');
  await ana.startBoard();
  const { page } = ana;
  await ana.addFiles([picture('a.png'), picture('b.png')]);
  await expect(items(ana)).toHaveCount(2);
  await page.keyboard.press('Escape');
  const seen = await watch(ana);
  const middle = async (name: string): Promise<[number, number]> => {
    const box = (await page.getByRole('group', { name }).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const [x, y] = await middle('Picture a.png');
  await ana.drag(await middle('Picture b.png'), [x + 30, y + 20]);
  await expect(page.getByRole('group', { name: 'Gallery of 2 pictures' })).toBeVisible();
  // Only the one that was dragged moves, into the gallery in the place of the other.
  expect(await seen()).toEqual({ moved: 1, left: 1 });
  await expect(pictures(ana)).toHaveCount(0);
  await page.getByRole('button', { name: 'Separate all' }).click();
  await expect(items(ana)).toHaveCount(2);
  expect((await seen()).left).toBe(1);
});

test('the eraser takes many drawings in one go', async ({ person }) => {
  const ana = await person('Ana', { firefox: true });
  await ana.startBoard();
  const { page } = ana;
  for (let x = 300; x <= 700; x += 40) {
    await page.keyboard.press('p');
    await ana.drag([x, 250], [x + 10, 400], 6);
  }
  await expect(items(ana)).toHaveCount(11);
  await page.keyboard.press('e');
  await ana.drag([280, 320], [740, 330], 60);
  await expect(items(ana)).toHaveCount(0);
  await expect(pictures(ana)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(items(ana)).toHaveCount(11);
});

test('people can turn the animations off, which counts at once', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  const { page } = ana;
  await writeNote(ana, 500, 300, 'still');
  await page.getByRole('button', { name: 'Board settings' }).click();
  await page.getByLabel('Animate items when they are added or deleted').uncheck();
  await page.getByRole('button', { name: 'Save changes' }).click();
  const seen = await watch(ana);
  await page.mouse.click(500, 300);
  await page.keyboard.press('Delete');
  await expect(items(ana)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(items(ana)).toHaveCount(1);
  expect(await seen()).toEqual({ moved: 0, left: 0 });
});

test('people hear what they do themselves, and not what others do', async ({ person }) => {
  const [ana, ben] = await together(person);
  await settle(ben.page);
  const heard = { ana: [] as string[], ben: [] as string[] };
  const listen = ({ page }: Person, sounds: string[]) =>
    page.on('request', (request) => {
      const name = /\/(\w+)-[^/]*\.mp3$/.exec(request.url())?.[1];
      if (name && !sounds.includes(name)) sounds.push(name);
    });
  listen(ana, heard.ana);
  listen(ben, heard.ben);
  await writeNote(ana, 500, 300, 'loud');
  await expect.poll(() => heard.ana).toEqual(['add']);
  // Sounds that follow each other closely are one.
  await ana.page.waitForTimeout(700);
  await ana.page.mouse.click(500, 300);
  await ana.page.keyboard.press('Delete');
  await expect.poll(() => heard.ana).toEqual(['add', 'remove']);
  await expect(items(ben)).toHaveCount(0);
  expect(heard.ben).toEqual([]);
});

test('the trim of a card stays with it until the end', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  const { page } = ana;
  await page.getByRole('button', { name: 'Board settings' }).click();
  await page.getByText('Halloween', { exact: true }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await writeNote(ana, 500, 300, 'boo');
  await page.waitForTimeout(1500);
  await page.mouse.click(500, 300);
  const spider = await page.evaluate(async () => {
    const height = (element: Element) => {
      const { content, transform } = getComputedStyle(element, '::after');
      return content === 'none' ? null : new DOMMatrix(transform).f;
    };
    const before = height(document.querySelector('.item[data-item]')!);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    await new Promise(requestAnimationFrame);
    return { before, after: height(document.querySelector('main [inert]')!) };
  });
  // It hangs on a thread and moves slowly, so it is almost where it was.
  expect(spider.before).toBeGreaterThan(-10.9);
  expect(Math.abs(spider.after! - spider.before!)).toBeLessThan(1.5);
});
