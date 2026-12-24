import type { Page } from '@playwright/test';
import { expect, test, together, type Person } from './people';

/**
 * Stands in for the browser's own picker, which tests cannot operate. What it
 * returns is a real video track of a moving picture.
 */
async function pretendToHaveAScreen({ page }: Person): Promise<void> {
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const context = canvas.getContext('2d')!;
      let hue = 0;
      setInterval(() => {
        hue = (hue + 7) % 60;
        context.fillStyle = `hsl(${hue} 90% 45%)`;
        context.fillRect(0, 0, canvas.width, canvas.height);
      }, 50);
      return canvas.captureStream(15);
    };
  });
}

/** Red, green and blue in the middle of what someone sees. */
const color = (page: Page, tag: 'video' | 'img') =>
  page
    .locator(`[data-type=screen] ${tag}`)
    .evaluate((source: HTMLVideoElement | HTMLImageElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      context.drawImage(source, 0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    });

const isWarm = async (page: Page, tag: 'video' | 'img') => {
  const [red = 0, , blue = 255] = await color(page, tag);
  return red > 150 && blue < 90;
};

for (const [name, anaOptions, benOptions, tag] of [
  ['directly', {}, {}, 'video'],
  ['from Firefox', { firefox: true }, {}, 'video'],
  ['to Firefox', {}, { firefox: true }, 'video'],
  ['without a direct connection', { relayOnly: true }, { relayOnly: true }, 'img'],
] as const) {
  test(`a screen is shared ${name}`, async ({ person }) => {
    const [ana, ben] = await together(person, anaOptions, benOptions);
    await expect(ana.follow(ben)).toHaveAccessibleName(tag === 'video' ? /directly/ : /relay/);
    await pretendToHaveAScreen(ana);
    await ana.page.getByRole('button', { name: 'Share your screen' }).click();
    const screen = ben.page.getByRole('group', { name: 'Shared screen' });
    await expect(screen.getByText('Ana’s screen')).toBeVisible();
    await expect(screen.locator(tag)).toBeVisible();
    await expect.poll(() => isWarm(ben.page, tag)).toBe(true);
    const before = await color(ben.page, tag);
    await expect.poll(() => color(ben.page, tag)).not.toEqual(before);

    // Undo is for the board; it must not bring a stopped screen back.
    await ana.page.getByRole('button', { name: 'Stop sharing', exact: true }).click();
    await expect(screen).toHaveCount(0);
    await ana.page.keyboard.press('Control+z');
    await expect(ben.page.locator('[data-item]')).toHaveCount(0);

    await ana.page.getByRole('button', { name: 'Share your screen' }).click();
    await expect.poll(() => isWarm(ben.page, tag)).toBe(true);
    await ana.page.reload();
    await expect(ana.page.getByRole('group', { name: 'Shared screen' })).toHaveCount(0);
  });
}

test('someone who joins later sees the screen, and removing it stops the sharing', async ({
  person,
}) => {
  const [ana, ben] = await together(person);
  await pretendToHaveAScreen(ana);
  await ana.page.getByRole('button', { name: 'Share your screen' }).click();
  await expect.poll(() => isWarm(ben.page, 'video')).toBe(true);
  const cleo = await person('Cleo');
  await cleo.join(await ana.inviteLink());
  await expect(cleo.page.getByRole('group', { name: 'Shared screen' })).toBeVisible();
  await expect.poll(() => isWarm(cleo.page, 'video')).toBe(true);

  await ben.page.getByRole('group', { name: 'Shared screen' }).click();
  await ben.page.keyboard.press('Delete');
  await expect(ana.page.getByRole('button', { name: 'Share your screen' })).toBeVisible();
});

test('declining to share is not an error', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await ana.page.getByRole('button', { name: 'Share your screen' }).click();
  await expect(ana.page.getByText('Nothing was shared')).toBeVisible();
  await expect(ana.page.locator('[data-item]')).toHaveCount(0);
});

/** Shares a picture with a steady tone, as if it were the sound of the computer. */
async function pretendToShareSound({ page }: Person, filtered: boolean): Promise<void> {
  await page.evaluate((restrictOwnAudio) => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      setInterval(() => context.fillRect(0, 0, 1, 1), 50);
      const [video] = canvas.captureStream(15).getVideoTracks();
      const audio = new AudioContext();
      const output = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.connect(output);
      tone.start();
      const [sound] = output.stream.getAudioTracks();
      video!.getSettings = () => ({ displaySurface: 'monitor', width: 1280, height: 720 });
      sound!.getSettings = () => ({ restrictOwnAudio }) as MediaTrackSettings;
      return new MediaStream([video!, sound!]);
    };
  }, filtered);
}

/** How loud the shared screen is for someone, from 0 to 1. */
const loudness = ({ page }: Person) =>
  page.locator('[data-type=screen] video').evaluate(async (video: HTMLVideoElement) => {
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(video.srcObject as MediaStream).connect(analyser);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    await context.close();
    return Math.max(...samples.map(Math.abs));
  });

for (const filtered of [false, true]) {
  test(`voices are not heard twice when the browser ${
    filtered ? 'filters them out' : 'cannot filter them'
  }`, async ({ person }) => {
    const [ana, ben] = await together(person);
    await expect(ana.follow(ben)).toHaveAccessibleName(/directly/);
    for (const { page } of [ana, ben])
      await page.getByRole('button', { name: 'Join voice' }).click();
    await expect(ana.follow(ben)).toHaveAccessibleName(/in voice chat/);
    await pretendToShareSound(ana, filtered);
    await ana.page.getByRole('button', { name: 'Share your screen' }).click();
    await expect(ben.page.locator('[data-type=screen] video')).toBeVisible();
    const paused = ana.page.getByText('Sound paused while others talk');

    if (!filtered) {
      await expect(paused).toBeVisible();
      await ben.page.waitForTimeout(1000);
      expect(await loudness(ben)).toBeLessThan(0.01);
      // Nobody else can be heard any more, so there is nothing to repeat.
      await ben.page.getByRole('button', { name: 'Mute', exact: true }).click();
    }
    await expect(paused).toHaveCount(0);
    await expect.poll(() => loudness(ben)).toBeGreaterThan(0.1);
  });
}
