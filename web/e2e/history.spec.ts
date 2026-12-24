import { png } from './files';
import { expect, test, together, type Person } from './people';
import { QUERY } from './ports';

const picture = (name: string) => ({
  name,
  mimeType: 'image/png',
  buffer: png(300, 200),
});

const past = ({ page }: Person) => page.getByRole('region', { name: 'The board as it was' });
const view = ({ page }: Person) => page.getByRole('dialog', { name: /You are looking at/ });
const panel = ({ page }: Person) => page.getByRole('complementary', { name: 'Board history' });
const items = (person: Person) => person.board.locator('[data-item]');

async function openPanel(person: Person) {
  if (!(await panel(person).isVisible())) {
    await person.page.getByRole('button', { name: 'Board history' }).click();
  }
  return panel(person);
}

async function save(person: Person, name: string) {
  const list = await openPanel(person);
  await list.getByLabel('Save the board as it is now').fill(name);
  await list.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(list.getByRole('button', { name: `Look at ${name}` })).toBeVisible();
}

async function look(person: Person, name: string | RegExp) {
  const list = await openPanel(person);
  const label = typeof name === 'string' ? `Look at ${name}` : name;
  await list.getByRole('button', { name: label }).click();
  await expect(view(person)).toBeVisible();
}

async function write(person: Person, text: string, x: number, y: number) {
  await person.page.keyboard.press('n');
  await person.page.mouse.click(x, y);
  await person.page.keyboard.insertText(text);
  await person.page.keyboard.press('Escape');
  await person.page.keyboard.press('Escape');
}

/** How many moments a browser holds. */
const filesOf = ({ page }: Person) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const opening = indexedDB.open('fire-moss-moments');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const count = opening.result.transaction('moments').objectStore('moments').count();
          count.onsuccess = () => {
            opening.result.close();
            resolve(count.result);
          };
        };
      }),
  );

test('one deletes everything, and another brings it back with its files', async ({ person }) => {
  const [ana, ben] = await together(person);
  await write(ana, 'The plan', 300, 250);
  await write(ana, 'The budget', 300, 500);
  await ana.addFiles([picture('first.png'), picture('second.png')]);
  await expect(items(ben)).toHaveCount(4);

  await ana.board.focus();
  await ana.page.keyboard.press('Control+a');
  await ana.page.keyboard.press('Delete');
  await expect(items(ben)).toHaveCount(0);

  // Nobody asked for it, but the board from before is there for everyone. Cleo
  // comes when the pictures are already gone from the board, and still gets them.
  const cleo = await person('Cleo');
  await cleo.join(await ana.inviteLink());
  await cleo.sees(ana);
  await look(cleo, /Look at Before Ana deleted 4 items/);
  await expect(past(cleo).getByText('The plan')).toBeVisible();
  const color = await cleo.board.evaluate((board) => getComputedStyle(board).color);
  await expect(past(cleo).getByText('The plan')).toHaveCSS('color', color);
  await expect(past(cleo).getByRole('img', { name: 'first.png' })).toBeVisible();
  await expect(items(ana)).toHaveCount(0);

  await view(cleo).getByRole('button', { name: 'Bring back the whole board' }).click();
  await view(cleo).getByRole('button', { name: 'Bring it all back' }).click();
  await expect(view(cleo)).toBeHidden();
  for (const someone of [ana, ben, cleo]) {
    await expect(items(someone)).toHaveCount(4);
    await expect(someone.board.getByText('The budget')).toBeVisible();
    await expect(someone.board.getByRole('img', { name: 'second.png' })).toBeVisible();
  }

  // It is a change like any other.
  await cleo.board.focus();
  await cleo.page.keyboard.press('Control+z');
  await expect(items(ana)).toHaveCount(0);
  await cleo.page.keyboard.press('Control+Shift+z');
  await expect(items(ana)).toHaveCount(4);
});

test('earlier moments reach people behind a strict firewall', async ({ person }) => {
  const ana = await person('Ana', { relayOnly: true });
  await ana.startBoard();
  await ana.addFiles([picture('first.png'), picture('second.png'), picture('third.png')]);
  await expect(items(ana)).toHaveCount(3);
  await ana.page.keyboard.press('Control+a');
  await ana.page.keyboard.press('Delete');
  const link = await ana.inviteLink();
  await openPanel(ana);
  await expect(
    panel(ana).getByRole('button', { name: /^Look at Before Ana deleted/ }),
  ).toBeVisible();
  // From here on Ana has the moment and its pictures on disk only.
  await ana.page.reload();
  await expect(ana.board).toBeVisible();

  const ben = await person('Ben', { relayOnly: true });
  await ben.join(link);
  await look(ben, /Look at Before Ana deleted 3 items/);
  await expect(past(ben).getByRole('img', { name: 'third.png' })).toBeVisible();
});

test('looking at a moment stays private while the others work on', async ({ person }) => {
  const [ana, ben] = await together(person);
  await write(ana, '- [ ] Ask Kim', 300, 300);
  await ana.addFiles([picture('one.png'), picture('two.png')]);
  await expect(items(ana)).toHaveCount(3);
  await save(ana, 'Before the client call');
  await ben.page.getByRole('button', { name: 'Board history' }).click();
  await expect(
    panel(ben).getByRole('button', { name: /Before the client call.*by Ana/ }),
  ).toBeVisible();
  await write(ben, 'Written later', 300, 600);
  await expect(items(ana)).toHaveCount(4);

  await look(ana, 'Before the client call');
  await expect(view(ana).getByText('1 added since')).toBeVisible();
  await expect(past(ana).getByText('Written later')).toHaveCount(0);

  // None of these reach the board.
  const before = await items(ben).evaluateAll((all) => all.map((each) => each.outerHTML));
  await expect(past(ana).getByRole('checkbox')).toBeDisabled();
  await past(ana).focus();
  await ana.page.keyboard.press('Control+a');
  await ana.page.keyboard.press('Delete');
  await ana.page.keyboard.press('Control+z');
  await ana.page.keyboard.press('n');
  await ana.page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'pasted into the past');
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true }),
    );
  });
  const box = (await past(ana).locator('[data-type=image]').first().boundingBox())!;
  await ana.drag([box.x + 50, box.y + 50], [box.x + 200, box.y + 120]);
  await expect(view(ana).getByText(/picked/)).toHaveCount(0);

  // Ben works on, and Ana sees what that changes since then.
  await ben.board.getByText('Ask Kim').click();
  await ben.page.keyboard.press('Delete');
  await expect(view(ana).getByRole('button', { name: '1 deleted since' })).toBeVisible();
  await expect(past(ana).getByText('Ask Kim')).toBeVisible();
  const after = await items(ben).evaluateAll((all) => all.map((each) => each.outerHTML));
  expect(after).toEqual(before.filter((each) => !each.includes('Ask Kim')));

  // Only that one comes back, and what was written later stays.
  await view(ana).getByRole('button', { name: '1 deleted since' }).click();
  await view(ana).getByRole('button', { name: 'Bring back 1 item' }).click();
  await expect(ben.board.getByText('Ask Kim')).toBeVisible();
  await expect(items(ben)).toHaveCount(4);
  await expect(ben.board.getByText('Written later')).toBeVisible();
});

test('moments are named, renamed, stepped through and deleted', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await write(ana, 'One', 300, 300);
  await save(ana, 'First draft');
  await write(ana, 'Two', 700, 300);
  await save(ana, 'Second draft');
  await look(ana, 'First draft');
  await expect(past(ana).locator('[data-item]')).toHaveCount(1);
  await view(ana).getByRole('button', { name: 'Later moment' }).click();
  await expect(view(ana).getByText('Second draft.')).toBeVisible();
  await expect(past(ana).locator('[data-item]')).toHaveCount(2);
  await expect(view(ana).getByText('The board is still the same')).toBeVisible();

  // By keyboard: pick an item, let go of it, and leave.
  await past(ana).locator('[data-item]').first().focus();
  await ana.page.keyboard.press('Enter');
  await expect(view(ana).getByRole('button', { name: 'Bring back 1 item' })).toBeVisible();
  await ana.page.keyboard.press('Escape');
  await expect(view(ana).getByRole('button', { name: 'Bring back 1 item' })).toHaveCount(0);
  await ana.page.keyboard.press('Escape');
  await expect(view(ana)).toBeHidden();

  const list = panel(ana);
  await list.getByRole('button', { name: /^Rename First draft/ }).click();
  await list.getByLabel('Name of this moment').fill('The very first');
  await ana.page.keyboard.press('Enter');
  await expect(list.getByRole('button', { name: 'Look at The very first' })).toBeVisible();

  expect(await filesOf(ana)).toBe(2);
  await list.getByRole('button', { name: /^Delete The very first/ }).click();
  await list.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(list.getByRole('button', { name: /^Look at/ })).toHaveCount(1);
  // Its file no longer takes up space, and the board and the other moment are as they were.
  await expect.poll(() => filesOf(ana)).toBe(1);
  await expect(items(ana)).toHaveCount(2);
  await ana.page.reload();
  await expect(items(ana)).toHaveCount(2);
  await look(ana, 'Second draft');
  await expect(past(ana).getByText('Two')).toBeVisible();
});

test('someone who may only look sees earlier moments, and history survives a new link', async ({
  person,
}) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await write(ana, 'One', 300, 300);
  await ana.addFiles([picture('one.png'), picture('two.png')]);
  await expect(items(ana)).toHaveCount(3);
  await ana.page.keyboard.press('Escape');
  const [from, to] = await Promise.all(
    ['one.png', 'two.png'].map(async (name) => {
      const box = (await ana.board.getByRole('img', { name }).boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2] as [number, number];
    }),
  );
  await ana.drag(from!, to!);
  await expect(items(ana)).toHaveCount(2);
  await save(ana, 'First draft');
  await panel(ana).getByRole('button', { name: 'Close' }).click();
  const vera = await person('Vera');
  await vera.join(await ana.inviteLink('Can only look'));
  await expect(items(vera)).toHaveCount(2);
  await write(ana, 'Two', 300, 600);
  await expect(items(vera)).toHaveCount(3);

  const list = await openPanel(vera);
  await expect(list.getByRole('button', { name: 'Look at First draft' })).toBeVisible();
  await expect(list.getByRole('textbox')).toHaveCount(0);
  await expect(list.getByRole('button', { name: /^(Rename|Delete)/ })).toHaveCount(0);
  await look(vera, 'First draft');
  await expect(view(vera).getByText('1 added since')).toBeVisible();
  // Turning a page is private here, so everyone may, and nothing else.
  const page = (place: number) =>
    past(vera).getByRole('button', { name: new RegExp(`, ${place} of 2$`) });
  await expect(page(2)).toHaveAttribute('aria-current', 'true');
  await page(1).click();
  await expect(page(1)).toHaveAttribute('aria-current', 'true');
  await expect(vera.board.getByRole('button', { name: /, 2 of 2$/ })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(past(vera).getByRole('button', { name: /^Take/ })).toHaveCount(0);
  await past(vera).getByText('One').click();
  await past(vera).locator('[data-item]').first().focus();
  await vera.page.keyboard.press('Enter');
  await expect(view(vera).getByRole('button', { name: /Bring|Pick/ })).toHaveCount(0);
  await expect(view(vera).getByText('Click items')).toHaveCount(0);
  await view(vera).getByRole('button', { name: 'Back to the board' }).click();

  // The board gets another id in each browser, and its moments follow.
  await ana.page.getByRole('button', { name: 'Invite' }).click();
  await ana.page.getByRole('button', { name: 'Replace the link' }).click();
  await ana.page
    .getByRole('dialog', { name: 'Replace the link?' })
    .getByRole('button', { name: 'Replace the link' })
    .click();
  await expect(vera.page.getByText('Ana replaced the link to this board')).toBeVisible();
  await ana.page.reload();
  await expect(items(ana)).toHaveCount(3);
  // Only an invite says where Ana can be found now.
  await vera.page.goto(await ana.inviteLink('Can only look'));
  await vera.sees(ana);
  await save(ana, 'Second draft');
  await expect.poll(() => filesOf(vera)).toBe(2);
  // Both browsers still know that nothing else needs the file from before.
  await panel(ana)
    .getByRole('button', { name: /^Delete First draft/ })
    .click();
  await panel(ana).getByRole('button', { name: 'Delete', exact: true }).click();
  for (const someone of [ana, vera]) await expect.poll(() => filesOf(someone)).toBe(1);
  await look(vera, 'Second draft');
  await expect(past(vera).getByText('Two')).toBeVisible();
});

test('a saved copy of the board brings its history and the files of it', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles(picture('gone.png'));
  await expect(items(ana)).toHaveCount(1);
  await save(ana, 'With the picture');
  await ana.board.getByRole('img', { name: 'gone.png' }).click();
  await ana.page.keyboard.press('Delete');
  await expect(items(ana)).toHaveCount(0);
  await ana.page.getByRole('button', { name: 'Board settings' }).click();
  const downloading = ana.page.waitForEvent('download');
  await ana.page.getByRole('button', { name: 'Save a copy' }).click();
  const copy = await (await downloading).path();

  const ben = await person('Ben');
  await ben.page.goto(QUERY);
  await ben.page.getByLabel('Your name').fill('Ben');
  await ben.page.locator('input[type=file]').setInputFiles(copy);
  await expect(ben.board).toBeVisible();
  await look(ben, 'With the picture');
  await expect(past(ben).getByRole('img', { name: 'gone.png' })).toBeVisible();
});
