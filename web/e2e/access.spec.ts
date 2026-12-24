import type { Page } from '@playwright/test';
import { png } from './files';
import { expect, test, together, type Person } from './people';

const LOST = 'Your link to this board was replaced';

/** Leaves the board and waits until others have noticed. */
async function goAway(who: Person, others: Person[]): Promise<void> {
  await who.page.goto('about:blank');
  for (const other of others) await expect(other.follow(who)).toBeHidden({ timeout: 40_000 });
}

async function writeNote(page: Page, at: [number, number], text: string): Promise<void> {
  await page.mouse.dblclick(...at);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
}

const noteOf = (page: Page, text: string) => page.getByRole('group', { name: `Note: ${text}` });

test('someone who may only look sees everything live and can change nothing', async ({
  person,
}) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  await ana.startBoard();
  await writeNote(ana.page, [300, 300], '- [ ] water the ferns');
  await vera.join(await ana.inviteLink('Can only look'));
  await expect(vera.page.getByText('Looking only')).toBeVisible();
  await expect(ana.follow(vera)).toHaveAccessibleName(/looking only/);
  const seen = vera.page.getByRole('group', { name: /water the ferns/ });
  await expect(seen).toBeVisible();

  // Live: a name, a file, a note that moves.
  await ana.page.getByLabel('Board name').fill('Greenhouse');
  await expect(vera.page.getByText('Greenhouse')).toBeVisible();
  await ana.addFiles({ name: 'p.png', mimeType: 'image/png', buffer: png(60, 40) });
  await expect(vera.page.getByRole('img', { name: 'p.png' })).toBeVisible();

  // Nothing that changes the board is offered.
  for (const gone of [
    vera.page.getByRole('toolbar', { name: 'Tools' }),
    vera.page.getByLabel('Board name'),
    vera.page.getByLabel('Files to add'),
    vera.page.getByRole('button', { name: 'Share your screen' }),
  ]) {
    await expect(gone).toHaveCount(0);
  }
  await expect(seen.getByRole('checkbox')).toBeDisabled();

  // Nor does anything happen without being offered.
  await vera.page.keyboard.press('1');
  const box = (await seen.boundingBox())!;
  const middle: [number, number] = [box.x + box.width / 2, box.y + box.height - 12];
  const places = () =>
    ana.page
      .locator('[data-item]')
      .evaluateAll((all) => all.map((e) => `${e.getAttribute('aria-label')} ${e.style.cssText}`));
  const before = await places();
  await vera.page.mouse.click(...middle);
  await expect(vera.page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  for (const key of ['Delete', 'ArrowLeft', 'Control+d', 'Control+z', 'Enter', 'n']) {
    await vera.page.keyboard.press(key);
  }
  await vera.drag(middle, [middle[0] + 120, middle[1] + 60]);
  await writeNote(vera.page, [900, 600], 'graffiti');
  await vera.page.getByRole('img', { name: 'p.png' }).evaluate((image) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['x'], 'p.png', { type: 'image/png' }));
    const { x, y } = image.getBoundingClientRect();
    const at = { clientX: x + 4, clientY: y + 4, bubbles: true, cancelable: true };
    for (const type of ['dragover', 'drop']) {
      image.dispatchEvent(new DragEvent(type, { ...at, dataTransfer }));
    }
  });
  await expect(vera.page.getByText('You can only look at this board')).toHaveCount(1);
  await vera.page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'pasted');
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
  });
  await expect(vera.page.getByText('You can only look at this board')).toHaveCount(2);
  await ana.page.waitForTimeout(500);
  expect(await places()).toEqual(before);
  await expect(vera.page.getByText('graffiti')).toHaveCount(0);

  // Voice is open to everyone, and a viewer can only pass on what they have.
  await vera.page.getByRole('button', { name: 'Join voice' }).click();
  await expect(ana.follow(vera)).toHaveAccessibleName(/in voice chat/);
  await vera.page.getByRole('button', { name: 'Invite' }).click();
  await expect(vera.page.getByLabel('Can edit')).toHaveCount(0);
  await expect(vera.page.getByRole('button', { name: 'Replace the link' })).toHaveCount(0);
  await vera.page.getByRole('button', { name: 'Close' }).click();
  const walt = await person('Walt');
  await walt.join(await vera.inviteLink());
  await expect(walt.page.getByText('Looking only')).toBeVisible();
  await expect(walt.page.getByText('Greenhouse')).toBeVisible();
});

test('someone who may only look can read comments and not write any', async ({ person }) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  await ana.startBoard();
  await ana.addFiles('e2e/fixtures/voice.wav');
  await ana.page.getByRole('button', { name: 'Comment (Ctrl+Alt+M)' }).click();
  await ana.page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Louder here');
  await ana.page.keyboard.press('Enter');
  await vera.join(await ana.inviteLink('Can only look'));
  await vera.page.getByRole('button', { name: 'Comments, 1 unread' }).click();
  await vera.page
    .getByRole('complementary', { name: 'Comments' })
    .getByRole('button', { name: 'Louder here' })
    .click();
  const bubble = vera.page.getByRole('dialog', { name: /comment/i });
  await expect(bubble.getByText('Louder here')).toBeVisible();
  await expect(bubble.getByRole('textbox')).toHaveCount(0);
  await expect(bubble.getByRole('button', { name: 'Resolve' })).toHaveCount(0);
  await expect(bubble.getByRole('button', { name: 'Show everyone' })).toHaveCount(0);
  await bubble.getByRole('button', { name: 'Close' }).click();
  await vera.page.keyboard.press('c');
  await vera.page.keyboard.press('Control+Alt+m');
  await vera.page.mouse.click(300, 600);
  await expect(bubble).toHaveCount(0);

  // What was read stays read when the link is replaced.
  await expect(vera.page.getByRole('button', { name: 'Comments', exact: true })).toBeVisible();
  await ana.page.getByRole('button', { name: 'Invite' }).click();
  await ana.page.getByRole('button', { name: 'Replace the link' }).click();
  await ana.page
    .getByRole('dialog', { name: 'Replace the link?' })
    .getByRole('button', { name: 'Replace the link' })
    .click();
  await expect(vera.page.getByText('Ana replaced the link to this board')).toBeVisible();
  await vera.page.reload();
  await expect(vera.page.getByText('voice.wav')).toBeVisible();
  await expect(vera.page.getByRole('button', { name: 'Comments', exact: true })).toBeVisible();
});

test('someone who may only look finds areas, and passes on a link that only lets others look', async ({
  person,
}) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  await ana.startBoard();
  await ana.page.keyboard.press('f');
  await ana.drag([300, 250], [700, 550]);
  await ana.page.keyboard.type('Seeds');
  await ana.page.keyboard.press('Enter');
  await vera.join(await ana.inviteLink('Can only look'));
  const tab = vera.page.locator('.tab', { hasText: 'Seeds' });
  const before = await tab.boundingBox();
  await tab.click();
  await vera.page.keyboard.press('Enter');
  await expect(vera.page.getByLabel('Area title')).toHaveCount(0);
  await expect(vera.page.getByRole('button', { name: 'Rename' })).toHaveCount(0);
  await vera.page.keyboard.press('Control+g');
  expect(await tab.boundingBox()).toEqual(before);

  await vera.page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => void (document.body.dataset.copied = text);
  });
  await vera.page.getByRole('button', { name: 'Copy link' }).click();
  await expect(vera.page.getByText('whoever has it can look at the board')).toBeVisible();
  const copied = await vera.page.evaluate(() => document.body.dataset.copied!);
  const walt = await person('Walt');
  await walt.join(copied);
  await expect(walt.page.getByText('Looking only')).toBeVisible();
  await expect(walt.page.locator('.tab', { hasText: 'Seeds' })).toBeInViewport();
});

test('someone who may only look can compare versions and not add any', async ({ person }) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  const picture = (name: string, width: number) => ({
    ...{ name, mimeType: 'image/png', buffer: png(width, 200) },
  });
  await ana.startBoard();
  await ana.addFiles(picture('one.png', 300));
  await ana.page.getByLabel(/^File for a new version of/).setInputFiles(picture('two.png', 320));
  await vera.join(await ana.inviteLink('Can only look'));
  await vera.page.getByRole('button', { name: /Show all versions/ }).click();
  const dialog = vera.page.getByRole('dialog', { name: 'Versions of two.png' });
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Save version 1' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Add|Bring back|remark/ })).toHaveCount(0);
  await expect(dialog.getByLabel('File for a new version')).toHaveCount(0);
});

test('someone who may only look can present, but not call everyone along or reorder', async ({
  person,
}) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  await ana.startBoard();
  for (const [x, title] of [
    [200, 'Seeds'],
    [560, 'Tools'],
  ] as const) {
    await ana.page.keyboard.press('f');
    await ana.drag([x, 250], [x + 300, 450]);
    await ana.page.keyboard.type(title);
    await ana.page.keyboard.press('Enter');
    await ana.page.keyboard.press('Escape');
  }
  await vera.join(await ana.inviteLink('Can only look'));
  await expect(vera.page.locator('.tab', { hasText: 'Tools' })).toBeVisible();
  await vera.page.getByRole('button', { name: 'Present this board' }).click();
  const dialog = vera.page.getByRole('dialog', { name: 'Present' });
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: /^Move / })).toHaveCount(0);
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.locator('[draggable=true]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  const controls = vera.page.getByRole('toolbar', { name: 'Presenting' });
  await expect(controls.getByText('1 of 2')).toBeVisible();
  await expect(controls.getByRole('button', { name: 'Invite people here to follow' })).toHaveCount(
    0,
  );
  await expect(ana.page.getByText('Vera is presenting')).toHaveCount(0);

  // Whoever wants to come along still can.
  await ana.follow(vera).click();
  await expect(controls.getByText('Ana is following')).toBeAttached();
});

test('says "looking only" on a phone without running off the screen', async ({ person }) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  await ana.startBoard();
  await ana.page.getByLabel('Board name').fill('A board with quite a long name');
  await vera.join(await ana.inviteLink('Can only look'));
  await vera.page.setViewportSize({ width: 390, height: 780 });
  await expect(vera.page.getByText('A board with')).toBeVisible();
  await expect(vera.page.getByText('Looking only')).toBeInViewport({ ratio: 1 });
  await expect(vera.page.getByRole('button', { name: 'Board settings' })).toBeInViewport({
    ratio: 1,
  });
});

test('playback follows whoever can edit', async ({ person }) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  await ana.startBoard();
  await ana.addFiles('e2e/fixtures/voice.wav');
  await vera.join(await ana.inviteLink('Can only look'));
  const progress = vera.page.getByRole('progressbar', { name: 'Position in voice.wav' });
  await expect(progress).toBeVisible();
  await expect(vera.page.getByRole('button', { name: 'Play voice.wav' })).toHaveCount(0);
  await expect(vera.page.getByRole('slider')).toHaveCount(0);
  await ana.page.getByRole('button', { name: 'Play voice.wav' }).click();
  await expect.poll(() => progress.evaluate((bar: HTMLProgressElement) => bar.value)).not.toBe(0);
});

test('both kinds of link to one board stay apart in the same browser', async ({ person }) => {
  const [ana, ben] = [await person('Ana'), await person('Ben')];
  await ana.startBoard();
  await ana.page.getByLabel('Board name').fill('Greenhouse');
  const [look, edit] = [await ana.inviteLink('Can only look'), await ana.inviteLink('Can edit')];
  await ben.join(look);
  await expect(ben.page.getByText('Greenhouse')).toBeVisible();
  await ben.page.goto(edit);
  await expect(ben.page.getByLabel('Board name')).toHaveValue('Greenhouse');
  await ben.page.getByRole('button', { name: 'All boards' }).click();
  const boards = ben.page.getByRole('button', { name: /^Greenhouse/ });
  await expect(boards).toHaveCount(2);
  // What was seen is still there when nobody else is.
  await ana.context.close();
  await boards.filter({ hasText: 'Looking only' }).click();
  await expect(ben.board).toBeVisible();
  await expect(ben.page.getByText('Looking only')).toBeVisible();
  await expect(ben.page.getByText('Greenhouse')).toBeVisible();
});

test('removing someone leaves the others where they are', async ({ person }) => {
  const [ana, mallory] = await together(person);
  const cleo = await person('Cleo');
  const old = await ana.inviteLink('Can edit');
  await cleo.join(old);
  await cleo.sees(ana);
  await cleo.sees(mallory);
  await writeNote(ana.page, [300, 300], 'before');
  await expect(noteOf(mallory.page, 'before')).toBeVisible();
  // In the middle of writing, which has to survive.
  await cleo.page.mouse.dblclick(500, 600);
  await cleo.page.keyboard.type('half a ');
  const oldUrl = cleo.page.url();

  await ana.page.getByRole('button', { name: 'Invite' }).click();
  await ana.page.getByRole('button', { name: `Remove ${mallory.name}` }).click();
  await ana.page
    .getByRole('dialog', { name: `Remove ${mallory.name}?` })
    .getByRole('button', { name: `Remove ${mallory.name}` })
    .click();
  await expect(ana.page.getByText(`${mallory.name} no longer has access`)).toBeVisible();
  await expect(cleo.page.getByText('Ana replaced the link to this board')).toBeVisible();
  await expect(mallory.page.getByRole('alert')).toContainText(LOST);
  await expect(ana.follow(mallory)).toBeHidden();
  await expect(cleo.follow(mallory)).toBeHidden();

  await cleo.page.keyboard.type('sentence');
  await cleo.page.keyboard.press('Escape');
  await expect(noteOf(ana.page, 'half a sentence')).toBeVisible();
  expect(cleo.page.url()).not.toBe(oldUrl);
  await expect(noteOf(mallory.page, 'half a sentence')).toHaveCount(0);

  // What they hold does not bring them back, nor anyone they give it to.
  await mallory.page.reload();
  await expect(noteOf(mallory.page, 'before')).toBeVisible();
  await mallory.page.goto(old);
  await expect(mallory.page.getByRole('alert')).toContainText(LOST);
  await expect(noteOf(mallory.page, 'before')).toBeVisible();
  const friend = await person('Friend');
  await friend.join(old);
  await expect(friend.page.getByRole('alert')).toContainText(LOST);
  // The two can still meet on the board that was left, and both are told.
  await friend.sees(mallory);
  await expect(friend.page.getByRole('alert')).toContainText(LOST);
  await expect(mallory.page.getByRole('alert')).toContainText(LOST);

  // Everything Cleo had is stored under the new link, also when alone.
  await goAway(ana, [cleo]);
  await cleo.page.reload();
  await expect(noteOf(cleo.page, 'half a sentence')).toBeVisible();
  // The old link leads there too.
  await cleo.page.goto('about:blank');
  await cleo.page.goto(oldUrl);
  await expect(noteOf(cleo.page, 'half a sentence')).toBeVisible();
  await cleo.page.getByRole('button', { name: 'All boards' }).click();
  await expect(cleo.page.getByRole('button', { name: /Opened/ })).toHaveCount(1);
});

test('people who are away come back only if they were ticked', async ({ person }) => {
  const [ana, ben] = await together(person);
  const cleo = await person('Cleo');
  const old = await ana.inviteLink('Can edit');
  await cleo.join(old);
  await cleo.sees(ana);
  await ana.sees(cleo);
  await goAway(ben, [ana]);
  await goAway(cleo, [ana]);

  await ana.page.getByRole('button', { name: 'Invite' }).click();
  await ana.page.getByRole('button', { name: 'Replace the link' }).click();
  const dialog = ana.page.getByRole('dialog', { name: 'Replace the link?' });
  await expect(dialog.getByRole('checkbox')).toHaveCount(2);
  await dialog.getByRole('checkbox', { name: 'Ben' }).check();
  await dialog.getByRole('button', { name: 'Replace the link' }).click();
  await expect(ana.page.getByText('The old link no longer works')).toBeVisible();
  await writeNote(ana.page, [300, 300], 'after');

  await ben.page.goto(old);
  await expect(ben.page.getByText('Ana replaced the link to this board')).toBeVisible();
  await expect(noteOf(ben.page, 'after')).toBeVisible();
  await ana.sees(ben);

  await cleo.page.goto(old);
  await expect(cleo.page.getByRole('alert')).toContainText(LOST);
  await expect(noteOf(cleo.page, 'after')).toHaveCount(0);
  await cleo.page.goto(await ben.inviteLink('Can edit'));
  await expect(noteOf(cleo.page, 'after')).toBeVisible();
  await expect(cleo.page.getByText(LOST)).toHaveCount(0);
});
