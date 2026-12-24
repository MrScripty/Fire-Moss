import { BUILD_MS, build, Keeper } from './keeper';
import { expect, test, together, type Person } from './people';
import { connect, panelOf, startPumas, type FakePumas } from './pumas';

let pumas: FakePumas;
test.beforeAll(async () => {
  pumas = await startPumas({ speaks: true });
});
test.afterAll(() => pumas.close());

/** What Pumas was asked in this test, as several run at once. */
const askedFor = (words: string) =>
  pumas.asked.filter(({ body }) => JSON.stringify(body).includes(words));

async function offer(who: Person): Promise<void> {
  await connect(who, pumas.address);
  await panelOf(who).getByText('Let others use your models').click();
  await panelOf(who).getByRole('button', { name: 'Offer to this board' }).click();
  await expect(who.page.getByRole('button', { name: /^Offering \d model/ })).toBeVisible();
}

async function openPanel(who: Person): Promise<void> {
  await who.page.getByRole('button', { name: 'Generate with Pumas' }).click();
  await expect(panelOf(who)).toBeVisible();
}

async function ask(who: Person, prompt: string, action = 'Write'): Promise<void> {
  await panelOf(who)
    .getByLabel(action === 'Speak' ? 'What to say' : 'What to make')
    .fill(prompt);
  await panelOf(who).getByRole('button', { name: action, exact: true }).click();
}

test('someone without Pumas uses the models of someone else', async ({ person }) => {
  const [ana, ben] = await together(person);
  const panel = panelOf(ben);
  // Nothing is on this computer, and nobody goes looking for it.
  const local: string[] = [];
  ben.page.on('request', (request) => {
    if (request.url().includes('127.0.0.1')) local.push(request.url());
  });
  await openPanel(ben);
  await expect(panel.getByRole('button', { name: 'Connect to Pumas' })).toBeVisible();

  await offer(ana);
  await expect(
    ben.page.getByText('Ana lets you use the AI models on their computer'),
  ).toBeVisible();
  await expect(panel.getByLabel('Model')).toHaveValue(/ writer$/);
  await expect(panel.locator('optgroup')).toHaveAttribute('label', 'On Ana’s computer');
  await expect(panel.getByRole('button', { name: 'Connect to Pumas' })).toBeHidden();
  await expect(panel.getByText('Ana can read what you write here.')).toBeVisible();

  await ben.page.mouse.dblclick(300, 300);
  await ben.page.keyboard.type('ferns like shade');
  await ben.page.keyboard.press('Escape');
  await expect(panel.getByText('and the selected notes that go with it')).toBeVisible();
  await ask(ben, 'About moss');
  for (const { page } of [ana, ben]) {
    await expect(page.getByRole('heading', { name: 'Moss' })).toBeVisible();
    await expect(page.getByText('slowly.')).toBeVisible();
  }
  const [asked] = askedFor('About moss');
  expect(asked).toMatchObject({ path: '/v1/chat/completions', body: { model: 'writer' } });
  expect(JSON.stringify(asked!.body)).toContain('ferns like shade');

  await panel.getByText('Picture', { exact: true }).click();
  await panel.getByLabel('Size').selectOption('Small square, 512 × 512');
  await ask(ben, 'A mossy log', 'Make picture');
  await expect(ana.page.getByRole('img', { name: 'A mossy log.png' })).toBeVisible();
  await expect(ben.page.getByRole('img', { name: 'A mossy log.png' })).toBeVisible();

  await panel.getByText('Speech', { exact: true }).click();
  await ask(ben, 'Good morning', 'Speak');
  await expect(ben.page.getByRole('button', { name: 'Play Good morning.wav' })).toBeVisible();
  await expect(ana.page.getByRole('button', { name: 'Play Good morning.wav' })).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(local).toEqual([]);
});

test('whoever offers sees what is asked, and stops one request or all of them', async ({
  person,
}) => {
  const [ana, ben] = await together(person);
  await offer(ana);
  await openPanel(ben);
  await ask(ben, 'forever and a day');
  const requests = panelOf(ana).getByRole('list', { name: 'Requests from others' });
  await expect(requests.getByText('forever and a day')).toBeVisible();
  await expect(ana.page.getByRole('button', { name: 'Writing for Ben' })).toBeVisible();
  await expect(panelOf(ben).getByText('Ana’s computer is working on it')).toBeVisible();

  // One job.
  await requests.getByRole('button', { name: 'Stop text for Ben' }).click();
  await expect(panelOf(ben).getByRole('alert')).toContainText('Ana stopped this');
  await expect.poll(() => askedFor('forever and a day')[0]?.stopped).toBe(true);

  // The one who asked.
  await ask(ben, 'forever, once more');
  await expect(ana.page.getByRole('button', { name: 'Writing for Ben' })).toBeVisible();
  await panelOf(ben).getByRole('button', { name: 'Stop' }).click();
  await expect(ana.page.getByRole('button', { name: 'Offering 3 models' })).toBeVisible();
  await expect(panelOf(ben).getByRole('alert')).toHaveCount(0);

  // A model that is no longer ticked.
  await panelOf(ana).getByText('Models offered: 3').click();
  await panelOf(ana).getByLabel('painter').uncheck();
  await panelOf(ben).getByText('Picture', { exact: true }).click();
  await expect(panelOf(ben).getByText('Nobody here offers a model for this')).toBeVisible();
  await panelOf(ben).getByText('Text', { exact: true }).click();

  // Everything, in the middle of a text.
  await ask(ben, 'forever, the last time');
  await expect(ana.page.getByRole('button', { name: 'Writing for Ben' })).toBeVisible();
  await ana.page.getByRole('button', { name: 'Close' }).click();
  await ana.page.getByRole('button', { name: 'Stop offering' }).click();
  await expect(panelOf(ben).getByRole('alert')).toContainText('Ana stopped offering models');
  await expect(panelOf(ben).getByRole('button', { name: 'Connect to Pumas' })).toBeVisible();
  await expect.poll(() => askedFor('the last time')[0]?.stopped).toBe(true);
});

test('nobody goes on offering after a reload', async ({ person }) => {
  const [ana, ben] = await together(person);
  const link = await ben.inviteLink();
  await offer(ana);
  await openPanel(ben);
  await expect(panelOf(ben).getByRole('combobox', { name: 'Model' })).toBeVisible();
  await ana.page.reload();
  await expect(ana.page.getByRole('button', { name: 'Generate with Pumas' })).toBeVisible();
  await expect(ana.page.getByRole('button', { name: /^Offering/ })).toHaveCount(0);
  // Whoever is left knows at once, and still when they meet again.
  await expect(panelOf(ben).getByRole('button', { name: 'Connect to Pumas' })).toBeVisible();
  await ana.page.goto('about:blank');
  await ana.page.goto(link);
  await expect(ana.follow(ben)).toBeVisible({ timeout: 40_000 });
  await expect(ben.follow(ana)).toBeVisible();
  await expect(ana.page.getByRole('button', { name: /^Offering/ })).toHaveCount(0);
  await expect(panelOf(ben).getByRole('button', { name: 'Connect to Pumas' })).toBeVisible();
});

test('people wait for each other, and carry on when the link is replaced', async ({ person }) => {
  const [ana, ben] = await together(person);
  const cleo = await person('Cleo');
  await cleo.join(await ana.inviteLink('Can edit'));
  await cleo.sees(ana);
  await offer(ana);
  await openPanel(ben);
  await openPanel(cleo);
  await ask(ben, 'forever for Ben');
  await expect(ana.page.getByRole('button', { name: 'Writing for Ben' })).toBeVisible();
  await ask(cleo, 'Moss for Cleo');
  await expect(panelOf(cleo).getByText('Number 1 in line for Ana’s computer')).toBeVisible();
  await expect(ana.page.getByRole('button', { name: 'Writing for Ben, 1 waiting' })).toBeVisible();

  // Removing whoever has a turn stops their work, and nobody else notices.
  await ana.page.getByRole('button', { name: 'Invite' }).click();
  await ana.page.getByRole('button', { name: 'Remove Ben' }).click();
  await ana.page
    .getByRole('dialog', { name: 'Remove Ben?' })
    .getByRole('button', { name: 'Remove Ben' })
    .click();
  await expect(panelOf(ben).getByRole('alert')).toContainText('The connection to Ana was lost');
  await expect.poll(() => askedFor('forever for Ben')[0]?.stopped).toBe(true);
  // Ben's unfinished note, and Cleo's.
  await expect(cleo.page.getByRole('heading', { name: 'Moss' })).toHaveCount(2);
  await expect(panelOf(cleo).getByRole('button', { name: 'Write' })).toBeVisible();

  await ask(cleo, 'Another for Cleo');
  await expect(cleo.page.getByRole('heading', { name: 'Moss' })).toHaveCount(3);
  await expect(panelOf(cleo).getByRole('alert')).toHaveCount(0);
});

test('someone who may only look is not offered anything', async ({ person }) => {
  const [ana, vera] = [await person('Ana'), await person('Vera')];
  await ana.startBoard();
  await vera.join(await ana.inviteLink('Can only look'));
  await vera.sees(ana);
  await offer(ana);
  // Has arrived for sure once something later has.
  await ana.page.getByLabel('Board name').fill('Greenhouse');
  await expect(vera.page.getByText('Greenhouse')).toBeVisible();
  await expect(vera.page.getByText('Ana lets you use')).toHaveCount(0);
  await expect(vera.page.getByRole('button', { name: 'Generate with Pumas' })).toHaveCount(0);
});

test('a keeper on the board neither lends nor gets in the way', async ({ person }) => {
  test.setTimeout(BUILD_MS);
  const keeper = await Keeper.start(
    await build('--bin', 'fire-moss-keeper'),
    '--name',
    'the attic',
  );
  try {
    const [ana, ben] = await together(person);
    await keeper.command('add', await ana.inviteLink());
    await expect(ana.page.getByText('Kept online by the attic')).toBeVisible();
    await expect(ben.page.getByText('Kept online by the attic')).toBeVisible();
    await openPanel(ben);
    await expect(panelOf(ben).getByRole('link', { name: 'Fire Moss Keeper' })).toBeVisible();
    await expect(panelOf(ben).getByRole('button', { name: 'Connect to Pumas' })).toBeVisible();

    await offer(ana);
    await expect(panelOf(ben).locator('optgroup')).toHaveCount(1);
    await expect(panelOf(ben).locator('optgroup')).toHaveAttribute('label', 'On Ana’s computer');
    await ask(ben, 'Moss with a keeper');
    await expect(ben.page.getByRole('heading', { name: 'Moss' })).toBeVisible();
    await expect(ana.page.getByRole('heading', { name: 'Moss' })).toBeVisible();
    await expect(panelOf(ben).getByRole('alert')).toHaveCount(0);
    await expect(ben.page.getByText('Kept online by the attic')).toBeVisible();
  } finally {
    await keeper.remove();
  }
});
