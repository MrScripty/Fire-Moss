import type { Page } from '@playwright/test';
import { glb, png } from './files';
import { expect, test, together, type Person } from './people';

const paused = (page: Page, tag: 'audio' | 'video') =>
  page.locator(`[data-item] ${tag}`).evaluate((media: HTMLMediaElement) => media.paused);
const time = (page: Page, tag: 'audio' | 'video') =>
  page.locator(`[data-item] ${tag}`).evaluate((media: HTMLMediaElement) => media.currentTime);

test('pictures reach everyone', async ({ person }) => {
  const [ana, ben] = await together(person);
  const picture = { name: 'photo.png', mimeType: 'image/png', buffer: png(900, 600, true) };
  expect(picture.buffer.length).toBeGreaterThan(1_000_000);
  await ana.addFiles(picture);
  const image = ben.page.getByRole('img', { name: 'photo.png' });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
    .toEqual([900, 600]);
});

for (const [name, tag, mimeType] of [
  ['tone.mp3', 'audio', 'audio/mpeg'],
  ['bars.webm', 'video', 'video/webm'],
] as const) {
  test(`${tag} plays, seeks and pauses for everyone`, async ({ person }) => {
    const [ana, ben] = await together(person);
    await ana.addFiles(`e2e/fixtures/${name}`);
    expect(mimeType).toContain(tag);
    await ben.page.getByRole('button', { name: `Play ${name}` }).click();
    for (const { page } of [ana, ben]) {
      await expect.poll(() => paused(page, tag)).toBe(false);
      await expect.poll(() => time(page, tag)).toBeGreaterThan(0.3);
    }
    await ana.page.getByRole('button', { name: `Pause ${name}` }).click();
    for (const { page } of [ana, ben]) await expect.poll(() => paused(page, tag)).toBe(true);
    const drift = Math.abs((await time(ana.page, tag)) - (await time(ben.page, tag)));
    expect(drift).toBeLessThan(0.45);
    await ben.page.getByLabel(`Position in ${name}`).fill('1.5');
    await expect.poll(() => time(ana.page, tag)).toBeCloseTo(1.5, 1);
  });
}

test('the picture follows the timeline while it is dragged', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles('e2e/fixtures/bars.webm');
  const slider = ana.page.getByLabel('Position in bars.webm');
  await ana.page.getByRole('button', { name: 'Play bars.webm' }).click();
  await expect.poll(() => time(ben.page, 'video')).toBeGreaterThan(0.2);
  const length = await ana.page
    .locator('video')
    .evaluate((video: HTMLVideoElement) => video.duration);

  const box = (await slider.boundingBox())!;
  const at = (share: number) =>
    [box.x + 8 + (box.width - 16) * share, box.y + box.height / 2] as const;
  await ana.page.mouse.move(...at(0.2));
  await ana.page.mouse.down();
  for (const share of [0.3, 0.7, 0.5]) {
    await ana.page.mouse.move(...at(share), { steps: 4 });
    // The button is still down.
    await expect.poll(() => time(ana.page, 'video')).toBeCloseTo(length * share, 0.9);
    expect(Number(await slider.inputValue())).toBeCloseTo(length * share, 0.9);
    await ana.page.mouse.move(at(share)[0] + 1, at(share)[1]);
    await expect.poll(() => time(ben.page, 'video')).toBeCloseTo(length * share, 0.9);
  }
  await ana.page.mouse.up();
  // It was playing before, so it plays on.
  for (const { page } of [ana, ben]) await expect.poll(() => paused(page, 'video')).toBe(false);
});

/** How much of the model's canvas is clearly red. */
const redness = ({ page }: Person) =>
  page.locator('[data-type=model] canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let red = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! > 200 && data[i]! > data[i + 1]! * 1.8) red += 1;
    }
    return red / (data.length / 4);
  });

test('3D models are shown to everyone from the same angle', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles({ name: 'flag.glb', mimeType: 'model/gltf-binary', buffer: glb() });
  for (const someone of [ana, ben]) await expect.poll(() => redness(someone)).toBeGreaterThan(0.05);
  const before = await redness(ben);

  // Ana turns it until the flat triangle is seen from the side.
  const box = (await ana.page.locator('[data-type=model]').boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await ana.page.mouse.dblclick(x, y);
  await expect(ana.page.getByRole('application', { name: /flag\.glb/ })).toBeFocused();
  await ana.drag([x, y], [x - 97, y]);
  await expect.poll(() => redness(ben)).toBeLessThan(before / 3);
});

test('a damaged file is reported instead of shared', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('nope') });
  await expect(ana.page.getByText('This browser cannot open broken.png')).toBeVisible();
  await expect(ana.page.locator('[data-item]')).toHaveCount(0);
});

test('other files can be saved', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles({ name: 'plan.html', mimeType: 'text/html', buffer: Buffer.from('<b>hi') });
  const [download] = await Promise.all([
    ben.page.waitForEvent('download'),
    ben.page.getByRole('button', { name: 'Save plan.html' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('plan.html');
});
