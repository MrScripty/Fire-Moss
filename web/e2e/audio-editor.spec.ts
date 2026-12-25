import { readFile } from 'node:fs/promises';
import { wav } from './files';
import { expect, test, together, type Person } from './people';

const tone = (name: string, pitch: number, seconds: number, level = 0.4) => ({
  name,
  mimeType: 'audio/wav',
  buffer: wav(level, seconds, pitch),
});
const LOW = 500;
const HIGH = 2000;

const itemOf = ({ page }: Person, name: string) =>
  page.getByRole('group', { name: `Clip ${name}` });
const editorOf = ({ page }: Person, name: string | RegExp) => page.getByRole('dialog', { name });
const clips = (person: Person, name: string | RegExp = /./) =>
  editorOf(person, /./).getByRole('button', { name }).and(person.page.locator('[data-clip]'));
const addSounds = async ({ page }: Person, files: ReturnType<typeof tone>[]) => {
  await page.getByRole('button', { name: 'Add sound' }).click();
  await page.getByLabel('Sound files to add').setInputFiles(files);
};

async function openEditor(person: Person, name: string) {
  await itemOf(person, name).dblclick({ position: { x: 60, y: 14 } });
  await expect(clips(person)).not.toHaveCount(0);
  return editorOf(person, name);
}

/** Moves the playhead from the start with the keyboard, to an exact time. */
async function goTo({ page }: Person, time: string): Promise<void> {
  const playhead = page.getByRole('slider', { name: 'Playhead' });
  await playhead.focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 400; i += 1) {
    if ((await playhead.getAttribute('aria-valuetext')) === time) return;
    await page.keyboard.press('ArrowRight');
  }
  throw new Error(`The playhead never came to ${time}`);
}

/**
 * How loud a tone is in what the board plays, around some moments in seconds.
 * The amplitude is found by comparing with the tone itself (Goertzel).
 */
async function heard(person: Person, name: string, pitch: number, moments: number[]) {
  return itemOf(person, name)
    .locator('audio')
    .evaluate(
      async (audio: HTMLAudioElement, { pitch, moments }) => {
        const file = await (await fetch(audio.src)).arrayBuffer();
        const buffer = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(file);
        const samples = buffer.getChannelData(0);
        return moments.map((moment) => {
          const [from, count] = [Math.round((moment - 0.05) * 48_000), 4800];
          let [re, im] = [0, 0];
          for (let i = 0; i < count; i += 1) {
            const value = samples[from + i] ?? 0;
            re += value * Math.cos((2 * Math.PI * pitch * i) / 48_000);
            im += value * Math.sin((2 * Math.PI * pitch * i) / 48_000);
          }
          return Math.round((Math.hypot(re, im) * 2 * 100) / count) / 100;
        });
      },
      { pitch, moments },
    );
}

test('a sound is cut, arranged and layered, and the board plays the result', async ({ person }) => {
  const ana = await person('Ana');
  const { page } = ana;
  await ana.startBoard();
  await ana.addFiles(tone('voice.wav', LOW, 4));
  const editor = await openEditor(ana, 'voice.wav');
  await expect(clips(ana)).toHaveCount(1);

  // Cut at one second, and let the rest begin at two.
  await goTo(ana, '1 second');
  await page.keyboard.press('s');
  await expect(clips(ana, 'voice.wav, on voice, starts at 1 second, 3 seconds long')).toBeVisible();
  await goTo(ana, '2 seconds');
  const [left, right] = [clips(ana).first(), clips(ana).last()];
  const [from, to] = [(await right.boundingBox())!, (await left.boundingBox())!];
  const y = from.y + from.height * 0.6;
  // Nearly to two seconds: the playhead there attracts it.
  const second = to.width;
  await ana.drag([from.x + second / 2, y], [from.x + second * 1.5 + 3, y]);
  await expect(clips(ana, 'starts at 2 seconds, 3 seconds long')).toBeVisible();

  // A second sound plays at the same time, on its own track.
  await goTo(ana, '3 seconds');
  await addSounds(ana, [tone('bell.wav', HIGH, 1, 0.2)]);
  await expect(clips(ana, 'bell.wav, on bell, starts at 3 seconds, 1 second long')).toBeVisible();

  // It plays, and stops where it is.
  await page.keyboard.press('Space');
  await expect(editor.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  await expect(editor.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  const at = await page.getByRole('slider', { name: 'Playhead' }).getAttribute('aria-valuenow');
  expect(Number(at)).toBeGreaterThan(3.1);

  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = editorOf(ana, 'voice.weba');
  await expect(saved.getByText('Saved, the board plays this')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(saved).toBeHidden();
  const moments = [0.5, 1.5, 2.5, 3.5, 4.5];
  expect(await heard(ana, 'voice.weba', LOW, moments)).toEqual([
    expect.closeTo(0.4, 1),
    ...[0, expect.closeTo(0.4, 1), expect.closeTo(0.4, 1), expect.closeTo(0.4, 1)],
  ]);
  expect(await heard(ana, 'voice.weba', HIGH, moments)).toEqual([
    ...[0, 0, 0, expect.closeTo(0.2, 1), 0],
  ]);

  // The arrangement is still there to go on with, and undo on the board takes the mix back.
  const again = await openEditor(ana, 'voice.weba');
  await expect(clips(ana)).toHaveCount(3);
  await again.getByRole('button', { name: 'Close the editor' }).click();
  await page.keyboard.press('Control+z');
  await expect(itemOf(ana, 'voice.wav').getByText('Edited, not saved yet')).toBeVisible();
});

test('two people arrange one sound together, in different browsers', async ({ person }) => {
  const [ana, ben] = await together(person, {}, { firefox: true });
  await ana.addFiles(tone('voice.wav', LOW, 4));
  await expect(itemOf(ben, 'voice.wav').getByRole('button', { name: 'Play' })).toBeVisible();
  await openEditor(ana, 'voice.wav');
  await openEditor(ben, 'voice.wav');
  await expect(editorOf(ana, 'voice.wav').getByText('Ben also here')).toBeVisible();

  await goTo(ana, '1 second');
  await ana.page.keyboard.press('s');
  await expect(clips(ben)).toHaveCount(2);
  // The space bar plays, also after a button was clicked with the mouse.
  const mute = editorOf(ben, 'voice.wav').getByRole('button', { name: 'Mute voice' });
  await mute.click();
  await mute.click();
  await ben.page.keyboard.press('Space');
  await expect(ben.page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(mute).toHaveAttribute('aria-pressed', 'false');
  await ben.page.keyboard.press('Space');

  // Ben deletes the start and adds something, which Ana sees and does not undo.
  await clips(ben).first().click();
  await ben.page.keyboard.press('Delete');
  await goTo(ben, '0 seconds');
  await addSounds(ben, [tone('bell.wav', HIGH, 1, 0.2)]);
  await expect(clips(ana, /bell.wav, on bell/)).toBeVisible();
  await expect(clips(ana)).toHaveCount(2);
  await clips(ana, 'starts at 1 second').focus();
  await ana.page.keyboard.press('Shift+ArrowRight');
  await expect(clips(ben, 'starts at 1.5 seconds, 3 seconds long')).toBeVisible();
  await ana.page.keyboard.press('Control+z');
  await expect(clips(ben, 'starts at 1 second, 3 seconds long')).toBeVisible();
  await expect(clips(ana, /bell.wav/)).toBeVisible();

  await editorOf(ben, 'voice.wav').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editorOf(ana, 'voice.weba').getByText('Saved, the board plays this')).toBeVisible();
  await ana.page.getByRole('button', { name: 'Close the editor' }).click();
  await expect(itemOf(ana, 'voice.weba').locator('audio')).toBeAttached();
  expect(await heard(ana, 'voice.weba', LOW, [0.5, 2.5])).toEqual([0, expect.closeTo(0.4, 1)]);
  expect(await heard(ana, 'voice.weba', HIGH, [0.5, 2.5])).toEqual([expect.closeTo(0.2, 1), 0]);
});

test('an arrangement outlives closing the editor, and the deletion of its sound', async ({
  person,
}) => {
  const [ana, ben] = await together(person);
  const { page } = ana;
  await ana.addFiles(tone('voice.wav', LOW, 3));
  await openEditor(ana, 'voice.wav');
  await goTo(ana, '1 second');
  await page.keyboard.press('s');
  await page.getByRole('button', { name: 'Close the editor' }).click();
  await expect(page.getByText('Your arrangement is kept with voice.wav')).toBeVisible();
  await expect(itemOf(ben, 'voice.wav').getByText('Edited, not saved yet')).toBeVisible();

  const editor = await openEditor(ana, 'voice.wav');
  await expect(clips(ana)).toHaveCount(2);
  await itemOf(ben, 'voice.wav').click({ position: { x: 60, y: 14 } });
  await ben.page.keyboard.press('Delete');
  await expect(editor.getByText('This clip was deleted from the board')).toBeVisible();
  await editor.getByRole('button', { name: 'Put it back on the board' }).click();
  await expect(itemOf(ben, 'voice.wav').getByText('Edited, not saved yet')).toBeVisible();
  await expect(clips(ana)).toHaveCount(2);

  // Saved beside the original, in a format for other programs.
  await editor.getByRole('button', { name: 'Ways to save' }).click();
  await editor.getByLabel('Exact').check();
  await editor.getByRole('button', { name: 'Save as a new clip' }).click();
  await expect(itemOf(ben, 'voice 2.wav')).toBeVisible();
  await expect(itemOf(ben, 'voice 2.wav').getByText('Edited, not saved yet')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(itemOf(ben, 'voice 2.wav').locator('audio')).toBeAttached();
  expect(await heard(ben, 'voice 2.wav', LOW, [0.5, 1, 2.5])).toEqual([0.4, 0.4, 0.4]);
});

test('someone else’s file in the place of an arranged sound is pointed out', async ({ person }) => {
  const [ana, ben] = await together(person);
  await ana.addFiles(tone('voice.wav', LOW, 3));
  const editor = await openEditor(ana, 'voice.wav');
  await goTo(ana, '1 second');
  await ana.page.keyboard.press('s');
  await itemOf(ben, 'voice.wav').click({ position: { x: 60, y: 14 } });
  await ben.page
    .getByLabel(/^File for a new version of/)
    .setInputFiles(tone('retake.wav', HIGH, 2));
  const theirs = editorOf(ana, 'retake.wav');
  await expect(theirs.getByText('which was not made from this arrangement')).toBeVisible();
  await expect(clips(ana)).toHaveCount(2);
  await theirs.getByRole('button', { name: 'Start over with it' }).click();
  await expect(clips(ana, 'retake.wav, on retake, starts at 0 seconds, 2 seconds')).toBeVisible();
  await expect(clips(ana)).toHaveCount(1);
  await ana.page.keyboard.press('Control+z');
  await expect(clips(ana)).toHaveCount(2);
  await expect(editor).toBeHidden();
});

test('the keyboard alone is enough', async ({ person }) => {
  const [ana, cleo] = [await person('Ana'), await person('Cleo')];
  const { page } = ana;
  await ana.startBoard();
  const link = await ana.inviteLink('Can only look');
  await ana.addFiles(tone('voice.wav', LOW, 4));
  await itemOf(ana, 'voice.wav').focus();
  await page.keyboard.press('Enter');
  await expect(clips(ana)).toHaveCount(1);

  await goTo(ana, '1 second');
  await page.keyboard.press('Tab');
  // Past the name, the buttons and the volume of the track.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('Tab');
  await expect(clips(ana).first()).toBeFocused();
  await page.keyboard.press('[');
  await expect(clips(ana, 'starts at 1 second, 3 seconds long')).toBeFocused();
  await page.keyboard.press('Control+d');
  await expect(clips(ana, 'starts at 4 seconds, 3 seconds long')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(clips(ana, 'starts at 1 second')).toHaveAttribute('aria-pressed', 'true');
  await expect(clips(ana, 'starts at 4 seconds')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Shift+Delete');
  await expect(clips(ana, 'starts at 1 second, 3 seconds long')).toBeVisible();
  await expect(clips(ana)).toHaveCount(1);
  await expect(page.getByText('Deleted 1 clip')).toBeAttached();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(editorOf(ana, 'voice.wav')).toBeHidden();

  // Someone who may only look is told that there is more, and cannot open it.
  await cleo.join(link);
  await expect(itemOf(cleo, 'voice.wav').getByText('Edited, not saved yet')).toBeVisible();
  await itemOf(cleo, 'voice.wav').dblclick({ position: { x: 60, y: 14 } });
  await expect(cleo.page.getByRole('dialog')).toBeHidden();
});

/** So long that a page could not hold it decoded, and small as a file. */
function lecture(minutes: number): Buffer {
  const rate = 3000;
  const sound = Buffer.alloc(44 + rate * 60 * minutes, 128);
  wav(0, 0).copy(sound);
  sound.writeUInt32LE(sound.length - 8, 4);
  sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(rate, 24);
  sound.writeUInt32LE(rate, 28);
  sound.writeUInt16LE(1, 32);
  sound.writeUInt16LE(8, 34);
  sound.writeUInt32LE(sound.length - 44, 40);
  return sound;
}

test('files that cannot be read are named, and nothing else is lost', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.addFiles({
    name: 'song.mp3',
    mimeType: 'audio/mpeg',
    buffer: await readFile('e2e/fixtures/tone.mp3'),
  });
  const editor = await openEditor(ana, 'song.mp3');
  await addSounds(ana, [
    { name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('not a sound') },
    tone('bell.wav', HIGH, 1),
  ]);
  await expect(editor.getByRole('alert')).toContainText('This browser cannot read broken.wav');
  await expect(clips(ana, /bell.wav/)).toBeVisible();
  await addSounds(ana, [{ ...tone('lecture.wav', LOW, 0), buffer: lecture(45) }]);
  await expect(editor.getByRole('alert')).toContainText('lecture.wav is 45 minutes long');
  await expect(clips(ana)).toHaveCount(2);
});
