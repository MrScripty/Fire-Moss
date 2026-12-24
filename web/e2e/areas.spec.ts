import { expect, test, together, type Person } from './people';

const area = ({ page }: Person, title: string) =>
  page.getByRole('group', { name: `Area ${title}`, exact: true });
const tab = ({ page }: Person, title: string) => page.locator('.tab', { hasText: title });
const note = ({ page }: Person, text: string) =>
  page.getByRole('group', { name: `Note: ${text}`, exact: true });

async function writeNote({ page }: Person, text: string, x: number, y: number) {
  await page.mouse.dblclick(x, y);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

async function drawArea(
  person: Person,
  title: string,
  from: [number, number],
  to: [number, number],
) {
  await person.page.keyboard.press('f');
  await person.drag(from, to);
  await expect(person.page.getByRole('textbox', { name: 'Area title' })).toBeFocused();
  await person.page.keyboard.type(title);
  await person.page.keyboard.press('Enter');
  await expect(area(person, title)).toBeFocused();
  await person.page.keyboard.press('Escape');
}

const corner = async (locator: ReturnType<typeof note>) => {
  const { x, y } = (await locator.boundingBox())!;
  return [Math.round(x), Math.round(y)];
};

test('an area takes along what lies in it, for everyone', async ({ person }) => {
  const [ana, ben] = await together(person);
  await writeNote(ana, 'inside', 400, 350);
  await writeNote(ana, 'outside', 950, 350);
  await drawArea(ana, 'Moodboard', [220, 220], [640, 520]);
  await expect(area(ben, 'Moodboard')).toBeVisible();
  await expect(tab(ben, 'Moodboard')).toBeVisible();

  const [x, y] = await corner(note(ben, 'inside'));
  const outside = await corner(note(ben, 'outside'));
  // By the title.
  await ana.drag([250, 206], [300, 256]);
  await expect.poll(() => corner(note(ben, 'inside'))).toEqual([x! + 50, y! + 50]);
  // By the edge, with a neighbour in the way of nothing.
  await ana.drag([400, 570], [350, 520]);
  await expect.poll(() => corner(note(ben, 'inside'))).toEqual([x, y]);
  expect(await corner(note(ben, 'outside'))).toEqual(outside);

  // Ben drags something in, and from then on it belongs to it.
  await ben.drag([950, 350], [560, 420]);
  await tab(ben, 'Moodboard').click();
  await ben.page.keyboard.press('ArrowDown');
  await expect
    .poll(() => corner(note(ana, 'outside')))
    .toEqual([outside[0]! - 390, outside[1]! + 78]);
  await expect.poll(() => corner(note(ana, 'inside'))).toEqual([x, y! + 8]);

  // Deleting it keeps what is inside, and undo brings it back.
  await ben.page.keyboard.press('Delete');
  await expect(area(ana, 'Moodboard')).toHaveCount(0);
  await expect(note(ana, 'inside')).toBeVisible();
  await ben.page.keyboard.press('Control+z');
  await expect(area(ana, 'Moodboard')).toBeVisible();
  await tab(ben, 'Moodboard').click();
  await ben.page.getByRole('button', { name: 'Delete with contents' }).click();
  await expect(note(ana, 'inside')).toHaveCount(0);
  await expect(note(ana, 'outside')).toHaveCount(0);
});

test('the inside of an area works like the open board', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await drawArea(ana, 'Level 2', [200, 200], [900, 600]);
  await writeNote(ana, 'one', 350, 330);
  await writeNote(ana, 'two', 650, 330);
  await expect(ana.page.getByRole('group', { name: /^Note/ })).toHaveCount(2);

  // A rectangle selects what it touches, but not the area around it.
  await ana.drag([210, 215], [800, 450]);
  await expect(ana.page.getByRole('button', { name: 'Make an area' })).toBeVisible();
  await ana.page.keyboard.press('Delete');
  await expect(ana.page.getByRole('group', { name: /^Note/ })).toHaveCount(0);
  await expect(area(ana, 'Level 2')).toBeVisible();

  await ana.page.keyboard.press('p');
  await ana.drag([300, 300], [600, 500]);
  await expect(ana.page.getByRole('group', { name: 'Drawing' })).toHaveCount(1);
  await ana.page.keyboard.press('h');
  const before = await corner(area(ana, 'Level 2'));
  await ana.drag([700, 500], [740, 530]);
  expect(await corner(area(ana, 'Level 2'))).toEqual([before[0]! + 40, before[1]! + 30]);
});

test('areas can be made, named, copied and deleted from the keyboard', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await writeNote(ana, 'a', 400, 300);
  await writeNote(ana, 'b', 750, 420);
  await ana.page.keyboard.press('Control+a');
  await ana.page.keyboard.press('Control+g');
  await ana.page.keyboard.type('Wiring');
  await ana.page.keyboard.press('Enter');
  await expect(area(ana, 'Wiring')).toBeFocused();
  await ana.page.keyboard.press('Control+d');
  await expect(area(ana, 'Wiring')).toHaveCount(2);
  await expect(note(ana, 'a')).toHaveCount(2);
  await ana.page.keyboard.press('Shift+Delete');
  await expect(area(ana, 'Wiring')).toHaveCount(1);
  await expect(note(ana, 'a')).toHaveCount(1);
  // Away from it and back, because only arriving on an item selects it.
  await ana.page.keyboard.press('Tab');
  await area(ana, 'Wiring').focus();
  await ana.page.keyboard.press('Enter');
  await ana.page.keyboard.type('Cables');
  await ana.page.keyboard.press('Enter');
  await expect(area(ana, 'Cables')).toBeVisible();
});

test('a link leads to an area', async ({ person }) => {
  const [ana, ben] = await together(person);
  await drawArea(ana, 'Near', [100, 200], [400, 400]);
  await ana.page.keyboard.press('Escape');
  await ana.page.mouse.move(640, 400);
  await ana.page.mouse.wheel(4000, 3000);
  await drawArea(ana, 'Far', [300, 300], [700, 600]);
  await tab(ana, 'Far').click();
  await ana.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await ana.page.getByRole('button', { name: 'Copy link' }).click();
  await expect(ana.page.getByText('whoever has it can edit the board')).toBeVisible();
  const link = await ana.page.evaluate(() => navigator.clipboard.readText());

  /** All of it is on screen, and most of the screen is it. */
  const fills = (someone: Person) =>
    expect
      .poll(async () => {
        const box = await area(someone, 'Far').boundingBox();
        if (!box) return false;
        return box.x > 0 && box.y > 0 && box.width > 500 && box.x + box.width < 1280;
      })
      .toBe(true);

  // Someone new receives the board first.
  const eva = await person('Eva');
  await eva.join(link);
  await fills(eva);
  expect(eva.page.url()).not.toContain('area');

  // Ben has the board open already, and keeps it open.
  await expect(area(ben, 'Far')).toHaveCount(0);
  await ben.page.evaluate((hash) => (location.hash = hash), new URL(link).hash);
  await fills(ben);
  await expect(ben.follow(ana)).toBeVisible();
  expect(ben.page.url()).not.toContain('area');

  // An area that is gone is said to be.
  await ana.page.keyboard.press('Delete');
  await expect(area(ben, 'Far')).toHaveCount(0);
  await ben.page.evaluate((hash) => (location.hash = hash), new URL(link).hash);
  await expect(ben.page.getByText('The area that the link leads to is not here')).toBeVisible({
    timeout: 30_000,
  });
});

test('comments are about an area, or about the board seen through it', async ({ person }) => {
  const [ana, ben] = await together(person);
  await drawArea(ana, 'Moodboard', [300, 250], [700, 550]);
  const say = async (text: string) => {
    await ana.page.getByRole('textbox', { name: 'Comment', exact: true }).fill(text);
    await ana.page.keyboard.press('Enter');
    await expect(ana.page.getByRole('dialog', { name: /comment/i })).toBeHidden();
  };
  const pins = ({ page }: Person) =>
    page.getByRole('group', { name: 'Comments on the board' }).getByRole('button');
  /** Where the pins point, from left to right. */
  const tips = async (someone: Person) => {
    const boxes = await Promise.all((await pins(someone).all()).map((pin) => pin.boundingBox()));
    return boxes
      .map((box) => [Math.round(box!.x), Math.round(box!.y + box!.height)])
      .sort(([a], [b]) => a! - b!);
  };

  // The empty inside leaves a comment to the board.
  await ana.page.keyboard.press('c');
  await ana.page.mouse.click(500, 400);
  await say('Something is missing here');
  await tab(ana, 'Moodboard').click();
  await ana.page.keyboard.press('Control+Alt+m');
  await say('Is this one finished?');
  await expect(pins(ben)).toHaveCount(2);
  const [onBoard, onArea] = await tips(ana);
  expect(onArea).toEqual([expect.closeTo(700, -1), expect.closeTo(250, -1)]);

  // Only the one about the area goes along with it.
  await ana.drag([330, 236], [380, 286]);
  const after = [onBoard, onArea!.map((value) => expect.closeTo(value + 50, -1))];
  await expect.poll(() => tips(ana)).toEqual(after);
  await expect.poll(() => tips(ben)).toEqual(after);

  await ana.page.keyboard.press('Delete');
  await expect(area(ana, 'Moodboard')).toHaveCount(0);
  await expect(ana.page.getByText('The comment about it stays on the board')).toBeVisible();
  await expect(pins(ben)).toHaveCount(2);
});
