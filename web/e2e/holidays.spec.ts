import { expect, test, type Person } from './people';

const settings = (person: Person) => person.page.getByRole('button', { name: 'Board settings' });
const save = (person: Person) => person.page.getByRole('button', { name: 'Save changes' }).click();
const shown = (person: Person, name: string) =>
  expect(person.board.locator(`.backdrop.${name}`)).toHaveCount(1);
const trim = (person: Person) => person.board.locator('.world');
const note = (person: Person) => person.board.locator('[data-type=note]');

/** Moves the clock of the page, which looks at the day again when it is shown. */
async function becomes(person: Person, time: string): Promise<void> {
  await person.page.clock.setSystemTime(new Date(time));
  await person.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

async function writeNote(person: Person, text: string): Promise<void> {
  await person.page.mouse.dblclick(500, 300);
  await person.page.keyboard.type(text);
  await person.page.keyboard.press('Escape');
}

test('on Christmas the screen dresses up by itself, for who wants that, and only that day', async ({
  person,
}) => {
  const [ana, ben] = [await person('Ana', { holidays: true }), await person('Ben')];
  await ana.page.clock.setSystemTime(new Date('2026-12-23T22:00:00'));
  await ana.startBoard();
  await ben.join(await ana.inviteLink());
  await ana.sees(ben);
  await writeNote(ana, 'Mulled wine');
  await shown(ana, 'mist');
  await expect(trim(ana)).not.toHaveAttribute('data-trim');

  await becomes(ana, '2026-12-24T08:00:00');
  await shown(ana, 'christmas');
  await expect(trim(ana)).toHaveAttribute('data-trim', 'christmas');
  await expect(note(ben)).toBeVisible();
  await shown(ben, 'mist');
  await expect(trim(ben)).not.toHaveAttribute('data-trim');

  // Settings say why, and turning it off for oneself leaves the board as it is.
  await settings(ana).click();
  await expect(ana.page.getByRole('radio', { name: 'Christmas' })).toBeChecked();
  await expect(ana.page.getByText('It is Christmas')).toBeVisible();
  await ana.page.getByRole('checkbox', { name: /^Dress up on/ }).uncheck();
  await expect(ana.page.getByText('It is Christmas')).toHaveCount(0);
  await expect(ana.page.getByRole('radio', { name: 'Mist' })).toBeChecked();
  await shown(ana, 'mist');
  await ana.page.getByRole('button', { name: 'Cancel' }).click();
  await shown(ana, 'christmas');

  await becomes(ana, '2026-12-26T00:01:00');
  await shown(ana, 'mist');
  await expect(trim(ana)).not.toHaveAttribute('data-trim');
});

test('a background chosen on a holiday takes its place for everyone, until the next one', async ({
  person,
}) => {
  const [ana, ben] = [
    await person('Ana', { holidays: true }),
    await person('Ben', { holidays: true }),
  ];
  for (const someone of [ana, ben]) {
    await someone.page.clock.setSystemTime(new Date('2026-12-24T20:00:00'));
  }
  await ana.startBoard();
  await ben.join(await ana.inviteLink());
  await ana.sees(ben);
  await writeNote(ana, 'Mulled wine');
  await expect(note(ben)).toBeVisible();
  for (const someone of [ana, ben]) await shown(someone, 'christmas');

  // Mist is what the board has already. Choosing it still has to show it.
  for (const name of ['Mist', 'Grid']) {
    await settings(ana).click();
    await ana.page.getByText(name, { exact: true }).click();
    await save(ana);
    for (const someone of [ana, ben]) {
      await shown(someone, name.toLowerCase());
      await expect(trim(someone)).not.toHaveAttribute('data-trim');
    }
  }
  await settings(ana).click();
  await expect(ana.page.getByRole('radio', { name: 'Grid' })).toBeChecked();
  await expect(ana.page.getByText('It is Christmas')).toHaveCount(0);
  await ana.page.getByRole('button', { name: 'Cancel' }).click();

  await becomes(ana, '2026-12-25T09:00:00');
  await shown(ana, 'grid');
  await ana.page.reload();
  await shown(ana, 'grid');
  await becomes(ana, '2027-10-31T09:00:00');
  await shown(ana, 'halloween');
  await becomes(ana, '2027-12-24T09:00:00');
  await shown(ana, 'christmas');
});

test('a holiday chosen for the board reaches everyone, and never gets in the way', async ({
  person,
}) => {
  const [ana, ben] = [await person('Ana'), await person('Ben')];
  await ana.startBoard();
  await ben.join(await ana.inviteLink());
  await ana.sees(ben);
  await writeNote(ana, 'Gifts');
  await expect(note(ben)).toBeVisible();
  const before = await note(ben).boundingBox();

  await settings(ana).click();
  await ana.page.getByText('Christmas', { exact: true }).click();
  await save(ana);
  for (const someone of [ana, ben]) {
    await shown(someone, 'christmas');
    await expect(trim(someone)).toHaveAttribute('data-trim', 'christmas');
  }

  expect(await note(ben).boundingBox()).toEqual(before);
  const edge = (person: Person) =>
    note(person).evaluate((element) => {
      const box = element.getBoundingClientRect();
      const { content, animationName } = getComputedStyle(element, '::after');
      // Just below the card, where the lights hang.
      const hit = document.elementFromPoint(box.x + box.width / 2, box.bottom + 8);
      return { content, animationName, caught: hit?.closest('[data-item]') !== null };
    });
  expect(await edge(ben)).toEqual({ content: '""', animationName: 'trim-breathe', caught: false });

  // Who wants no movement gets none here either.
  await settings(ben).click();
  await ben.page.getByRole('checkbox', { name: 'Let backgrounds move on my screen' }).uncheck();
  await save(ben);
  expect((await edge(ben)).animationName).toBe('none');
});

test('each holiday comes with its own scene and trim', async ({ person }) => {
  const ana = await person('Ana', { holidays: true });
  await ana.page.clock.setSystemTime(new Date('2027-02-04T12:00:00'));
  await ana.startBoard();
  await writeNote(ana, 'Dumplings');
  await shown(ana, 'mist');
  // The eve of Lunar New Year counts too.
  for (const [day, occasion] of [
    ['2027-02-05', 'lunar-new-year'],
    ['2027-02-06', 'lunar-new-year'],
    ['2027-10-31', 'halloween'],
    ['2027-12-24', 'christmas'],
  ] as const) {
    await becomes(ana, `${day}T12:00:00`);
    await shown(ana, occasion);
    await expect(trim(ana)).toHaveAttribute('data-trim', occasion);
    const pictures = await note(ana).evaluate((card) =>
      ['::before', '::after'].map((part) => getComputedStyle(card, part).backgroundImage),
    );
    expect(pictures.every((picture) => picture.includes('url('))).toBe(true);
  }
  await becomes(ana, '2027-12-26T12:00:00');
  await shown(ana, 'mist');
  await expect(trim(ana)).not.toHaveAttribute('data-trim');
});

test('weather moves behind the items and leaves them as they are', async ({ person }) => {
  const [ana, ben] = [await person('Ana'), await person('Ben')];
  await ana.startBoard();
  await ben.join(await ana.inviteLink());
  await ana.sees(ben);
  const picture = () =>
    ben.board
      .locator('.backdrop canvas')
      .evaluate((element) => (element as HTMLCanvasElement).toDataURL());
  for (const name of ['Clear', 'Rain', 'Storm', 'Snow', 'Fog']) {
    await settings(ana).click();
    await ana.page.getByRole('group', { name: 'Weather' }).getByText(name, { exact: true }).click();
    await save(ana);
    await shown(ben, name.toLowerCase());
    const before = await picture();
    await expect.poll(async () => (await picture()) !== before, { message: name }).toBe(true);
    await expect(trim(ben)).not.toHaveAttribute('data-trim');
  }
  await settings(ben).click();
  await ben.page.getByRole('checkbox', { name: 'Let backgrounds move on my screen' }).uncheck();
  await save(ben);
  const still = await picture();
  await ben.page.waitForTimeout(400);
  expect(await picture()).toBe(still);
});

for (const firefox of [false, true]) {
  test(`a greeting is heard once on the day, in ${firefox ? 'Firefox' : 'Chromium'}`, async ({
    person,
  }) => {
    const ana = await person('Ana', { holidays: true, firefox });
    await ana.page.clock.setSystemTime(new Date('2026-12-25T09:00:00'));
    await ana.page.addInitScript(() => {
      const heard: string[] = [];
      Object.assign(window, { heard });
      const native = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = async function play(this: HTMLMediaElement) {
        await native.call(this);
        heard.push(
          `${/([\w-]+)-[\w-]{8}\.mp3/.exec(this.src)?.[1]} ${Math.round(this.duration)} s`,
        );
      };
    });
    const heard = () => ana.page.evaluate(() => (window as unknown as { heard: string[] }).heard);
    await ana.startBoard();
    await ana.page.mouse.click(600, 400);
    await expect.poll(heard).toEqual(['christmas-greeting 4 s']);
    await ana.page.mouse.click(600, 400);
    // Firefox reports a connection that a reload cuts off as an error of the page.
    if (firefox) return;
    await ana.page.reload();
    await expect(ana.board).toBeVisible();
    await ana.page.mouse.click(600, 400);
    await ana.page.waitForTimeout(500);
    expect(await heard()).toEqual([]);
  });
}
