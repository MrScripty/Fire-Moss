import { readFile } from 'node:fs/promises';
import { glb, png, wav } from './files';
import { expect, test, together, type Person } from './people';

interface TestFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}
const picture = (name: string, width = 300, height = 200): TestFile => ({
  name,
  mimeType: 'image/png',
  buffer: png(width, height, true),
});
const sound = (name: string, level: number): TestFile => ({
  name,
  mimeType: 'audio/wav',
  buffer: wav(level, 12),
});

/** Does what a file dragged in from the computer does, at a point on the page. */
async function dragFile(
  { page }: Person,
  file: TestFile,
  at: { x: number; y: number },
  type: 'dragover' | 'drop',
): Promise<void> {
  const data = file.buffer.toString('base64');
  await page.evaluate(
    ({ data, name, mimeType, at, type }) => {
      const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([bytes], name, { type: mimeType }));
      document.elementFromPoint(at.x, at.y)!.dispatchEvent(
        new DragEvent(type, {
          dataTransfer,
          clientX: at.x,
          clientY: at.y,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { data, name: file.name, mimeType: file.mimeType, at, type },
  );
}

/** Adds a version with the button that appears when a file is selected. */
async function addVersion({ page }: Person, group: string, file: TestFile): Promise<void> {
  await page.getByRole('group', { name: group }).click({ position: { x: 12, y: 12 } });
  await page.getByLabel(/^File for a new version of/).setInputFiles(file);
}

const shownSize = ({ page }: Person, name: string) =>
  page
    .getByRole('group', { name: `Picture ${name}` })
    .getByRole('img')
    .evaluate((image: HTMLImageElement) => image.naturalWidth);

test('a file dropped on another one becomes its next version, or joins it in a gallery', async ({
  person,
}) => {
  const [ana, ben] = await together(person);
  await ana.addFiles(picture('render.png'));
  const item = ben.page.getByRole('group', { name: 'Picture render.png' });
  const box = (await item.boundingBox())!;
  const left = { x: box.x + box.width * 0.25, y: box.y + box.height / 2 };
  const right = { x: box.x + box.width * 0.75, y: left.y };
  const next = picture('render 2.png', 600, 400);

  await dragFile(ben, next, left, 'dragover');
  await expect(ben.page.getByText('New version')).toBeVisible();
  await expect(ben.page.getByText('Add to gallery')).toBeVisible();
  // Another kind of file has nothing to choose here.
  await dragFile(ben, sound('mix.wav', 0.1), { x: 5, y: 400 }, 'dragover');
  await dragFile(ben, sound('mix.wav', 0.1), left, 'dragover');
  await expect(ben.page.getByText('Add to gallery')).toBeHidden();

  await dragFile(ben, next, left, 'dragover');
  await dragFile(ben, next, left, 'drop');
  for (const someone of [ana, ben]) {
    await expect(someone.page.locator('[data-item]')).toHaveCount(1);
    await expect.poll(() => shownSize(someone, 'render 2.png')).toBe(600);
    await expect(someone.page.getByRole('button', { name: /^Version 2 of/ })).toBeVisible();
  }
  const after = (await ben.page
    .getByRole('group', { name: 'Picture render 2.png' })
    .boundingBox())!;
  expect(after).toEqual(box);

  // One step back is the first version again, for everyone.
  await ben.page.keyboard.press('Control+z');
  for (const someone of [ana, ben])
    await expect.poll(() => shownSize(someone, 'render.png')).toBe(300);
  await expect(ana.page.getByRole('button', { name: /^Version 2 of/ })).toBeHidden();

  await dragFile(ben, next, right, 'dragover');
  await dragFile(ben, next, right, 'drop');
  await expect(ana.page.getByRole('group', { name: 'Gallery of 2 pictures' })).toBeVisible();
});

test('earlier versions can be looked at, compared and brought back', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles(picture('render.png', 300, 200));
  await expect.poll(() => shownSize(ben, 'render.png')).toBe(300);
  await addVersion(ben, 'Picture render.png', picture('render 2.png', 600, 400));
  await ana.page.getByRole('button', { name: /^Version 2 of/ }).click();

  const { page } = ana;
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Versions of render 2.png');
  const rows = dialog.getByRole('listitem');
  await expect(rows).toHaveText([/Version 2.*On the board.*Ben,/s, /Version 1.*Ana,/s]);
  await dialog.getByRole('button', { name: 'Add the remark on version 1' }).click();
  await dialog.getByRole('textbox', { name: 'Remark on version 1' }).fill('before the new lights');
  await page.keyboard.press('Enter');
  await expect(rows.nth(1)).toContainText('before the new lights');

  await rows
    .nth(1)
    .getByRole('button', { name: /^Version 1/ })
    .click();
  await expect(dialog.getByRole('img', { name: 'Version 1, render.png' })).toBeVisible();
  await dialog.getByText('Compare two').click();
  await expect(dialog.getByRole('img', { name: 'A: version 1, render.png' })).toBeVisible();
  const second = dialog.getByRole('img', { name: 'B: version 2, render 2.png' });
  await expect(second).toBeVisible();

  // Both zoom together, and the slider moves with the keyboard.
  await dialog.getByRole('button', { name: 'Zoom in' }).click();
  const placed = await dialog
    .getByRole('img')
    .evaluateAll((images) => images.map((image) => (image as HTMLElement).style.transform));
  expect(placed).toHaveLength(2);
  expect(placed[0]).toContain('scale(1.25)');
  expect(placed[1]).toBe(placed[0]);
  await dialog.getByText('One over the other').click();
  const slider = dialog.getByRole('slider');
  const cut = () => second.evaluate((image) => image.parentElement!.style.clipPath);
  await expect.poll(cut).toContain('50%');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect.poll(cut).toContain('0%');
  // Nobody else notices any of this.
  await expect(ben.page.getByRole('dialog')).toHaveCount(0);
  expect(await shownSize(ben, 'render 2.png')).toBe(600);

  await dialog.getByRole('button', { name: 'Bring back version 1' }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Brought back from version 1');
  await expect.poll(() => shownSize(ben, 'render.png')).toBe(300);
  await expect(ben.page.getByRole('button', { name: /^Version 3 of/ })).toBeVisible();
});

test('mixes are compared at the same moment and equally loud', async ({ person }) => {
  const [ana, ben] = await together(person);
  // Remembers how loud each version is played.
  await ben.page.evaluate(() => {
    const gains: GainNode[] = [];
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode) {
      if (this instanceof GainNode && to instanceof AudioDestinationNode) gains.push(this);
      return connect.call(this, to);
    } as typeof AudioNode.prototype.connect;
    Object.assign(window, { gains });
  });
  const heard = () =>
    ben.page.evaluate(() =>
      (window as unknown as { gains: GainNode[] }).gains.map(({ gain }) => gain.value),
    );

  await ana.addFiles(sound('mix.wav', 0.5));
  await addVersion(ana, 'Audio clip mix.wav', sound('mix 2.wav', 0.25));
  await ben.page.getByRole('button', { name: /^Version 2 of/ }).click();
  const dialog = ben.page.getByRole('dialog');
  await dialog.getByText('Compare two').click();
  await expect(dialog.getByText('A is 6.0 dB louder.')).toBeVisible();
  const position = async () => Number(await dialog.getByLabel('Position').inputValue());

  await dialog.getByRole('button', { name: 'Play' }).click();
  await expect.poll(position).toBeGreaterThan(0.3);
  await expect.poll(async () => (await heard())[0]).toBeCloseTo(0.5, 1);
  expect((await heard())[1]).toBeCloseTo(0, 2);
  const before = await position();
  const listen = dialog.getByRole('group', { name: 'Listen to' });
  await listen.getByText('Version 2').click();
  await expect.poll(async () => (await heard())[1]).toBeCloseTo(1, 2);
  expect((await heard())[0]).toBeCloseTo(0, 2);
  expect(await position()).toBeGreaterThanOrEqual(before);
  await expect(dialog.getByRole('button', { name: 'Pause' })).toBeVisible();

  await dialog.getByLabel('Play both equally loud').uncheck();
  await listen.getByText('Version 1').click();
  await expect.poll(async () => (await heard())[0]).toBeCloseTo(1, 2);
  // On the board, nothing plays.
  expect(await ana.page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.paused)).toBe(
    true,
  );
});

test('videos play in step, and 3D models turn together', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  const bars = await readFile('e2e/fixtures/bars.webm');
  await ana.addFiles({ name: 'cut.webm', mimeType: 'video/webm', buffer: bars });
  // The same pictures with something behind them, so that it is another file.
  const longer = Buffer.concat([bars, Buffer.from([0xec, 0x81, 0])]);
  await addVersion(ana, 'Video cut.webm', {
    name: 'cut 2.webm',
    mimeType: 'video/webm',
    buffer: longer,
  });
  await ana.page.getByRole('button', { name: /^Version 2 of/ }).click();
  const dialog = ana.page.getByRole('dialog');
  await dialog.getByText('Compare two').click();
  await dialog.getByRole('button', { name: 'Play' }).click();
  const times = () =>
    dialog
      .locator('video')
      .evaluateAll((videos) => videos.map((video) => (video as HTMLVideoElement).currentTime));
  await expect.poll(async () => Math.min(...(await times()))).toBeGreaterThan(0.6);
  const [a, b] = await times();
  expect(Math.abs(a! - b!)).toBeLessThan(0.15);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await ana.page.keyboard.press('Delete');

  const model = (name: string, extra = '') => ({
    name,
    mimeType: 'model/gltf-binary',
    buffer: Buffer.concat([glb(), Buffer.from(extra)]),
  });
  await ana.addFiles(model('flag.glb'));
  await addVersion(ana, '3D model flag.glb', model('flag 2.glb', '    '));
  await ana.page.getByRole('button', { name: /^Version 2 of/ }).click();
  await dialog.getByText('Compare two').click();
  const red = () =>
    dialog.locator('canvas').evaluateAll((all) =>
      all.map((element) => {
        const canvas = element as HTMLCanvasElement;
        const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
        let count = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i]! > data[i + 1]! * 1.8) count += 1;
        return count / (data.length / 4);
      }),
    );
  await expect.poll(async () => Math.min(...(await red()))).toBeGreaterThan(0.03);
  const front = await red();
  await dialog.getByRole('application').focus();
  for (let i = 0; i < 8; i += 1) await ana.page.keyboard.press('ArrowRight');
  await expect.poll(async () => Math.max(...(await red()))).toBeLessThan(front[0]! / 2);
});

test('text files show what changed', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  const code = (name: string, text: string) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await ana.addFiles(code('part.json', '{\n"size": 1,\n"hue": 2\n}\n'));
  await addVersion(ana, 'File part.json', code('part.json', '{\n"size": 5,\n"hue": 2\n}\n'));
  await ana.page.getByRole('button', { name: /^Version 2 of/ }).click();
  const dialog = ana.page.getByRole('dialog');
  await dialog.getByText('Compare two').click();
  await expect(dialog.getByText('From A to B: 1 line added, 1 removed.')).toBeVisible();
  await expect(dialog.getByText('Added: "size": 5,')).toBeVisible();
});

test('earlier versions reach people behind a strict firewall, and are in their backups', async ({
  person,
}) => {
  const ana = await person('Ana', { relayOnly: true });
  await ana.startBoard();
  const [one, two] = [picture('render.png', 300, 200), picture('render 2.png', 600, 400)];
  await ana.addFiles(one);
  await addVersion(ana, 'Picture render.png', two);
  await expect(ana.page.getByRole('button', { name: /^Version 2 of/ })).toBeVisible();
  const link = await ana.inviteLink();
  // From here on Ana has the first version on disk only.
  await ana.page.reload();
  await expect(ana.board).toBeVisible();

  const ben = await person('Ben', { relayOnly: true });
  await ben.join(link);
  await expect.poll(() => shownSize(ben, 'render 2.png')).toBe(600);
  await ben.page.getByRole('button', { name: 'Board settings' }).click();
  const [download] = await Promise.all([
    ben.page.waitForEvent('download'),
    ben.page.getByRole('button', { name: 'Save a copy' }).click(),
  ]);
  const backup = await readFile(await download.path());
  expect(backup.includes(one.buffer) && backup.includes(two.buffer)).toBe(true);
});

test('a comment on an earlier version leads back to it', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles(picture('render.png'));
  const item = ana.page.getByRole('group', { name: 'Picture render.png' });
  await item.click({ position: { x: 12, y: 12 } });
  await ana.page.keyboard.press('Control+Alt+m');
  await ana.page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Too dark');
  await ana.page.keyboard.press('Enter');
  const pin = ({ page }: Person) =>
    page.getByRole('group', { name: 'Comments on the board' }).getByRole('button');
  await expect(pin(ben)).toBeVisible();
  await pin(ben).click();
  const bubble = ben.page.getByRole('dialog', { name: /^Comment/ });
  await expect(bubble.getByText('Too dark')).toBeVisible();
  await expect(bubble.getByRole('note')).toBeHidden();

  // A picture of another shape is fitted in, and the pin stays in its middle.
  const before = (await pin(ben).boundingBox())!;
  await addVersion(ana, 'Picture render.png', picture('render 2.png', 200, 400));
  await expect(bubble.getByText('This is about an earlier version of the file.')).toBeVisible();
  const after = (await pin(ben).boundingBox())!;
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);

  await bubble.getByRole('button', { name: 'Look at version 1' }).click();
  const versions = ben.page.getByRole('dialog', { name: 'Versions of render 2.png' });
  await expect
    .poll(() => versions.getByRole('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(300);
  await versions.getByRole('button', { name: 'Close' }).click();
  await expect(bubble.getByText('Too dark')).toBeVisible();
});

test('an earlier version is found by the name it had', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles(picture('draft.png'));
  await addVersion(ana, 'Picture draft.png', picture('final.png', 600, 400));
  await expect.poll(() => shownSize(ana, 'final.png')).toBe(600);
  await ana.page.keyboard.press('Control+k');
  await ana.page.keyboard.type('draft');
  await expect(ana.page.getByRole('option')).toContainText('Version 1 of final.png');
  await ana.page.keyboard.press('Enter');
  const versions = ana.page.getByRole('dialog', { name: 'Versions of final.png' });
  await expect
    .poll(() => versions.getByRole('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(300);
});
