import { BUILD_MS } from './keeper';
import { expect, test, together } from './people';
import { APP_ORIGIN } from './ports';
import { connect, HELPERS, panelOf, startPumas, type FakePumas } from './pumas';

for (const { name, helper } of HELPERS) {
  test.describe(`with ${name}`, () => {
    let pumas: FakePumas;
    test.beforeAll(async () => {
      test.setTimeout(BUILD_MS);
      pumas = await startPumas({ speaks: false, helper });
    });
    test.afterAll(() => pumas.close());

    test('what Pumas makes appears on the board for everyone', async ({ person }) => {
      const [ana, ben] = await together(person);
      const panel = panelOf(ana);
      await connect(ana, pumas.address);
      await panel.getByLabel('What to make').fill('About moss');
      await panel.getByRole('button', { name: 'Write' }).click();
      for (const { page } of [ana, ben]) {
        await expect(page.getByRole('heading', { name: 'Moss' })).toBeVisible();
        await expect(page.locator('strong')).toHaveText('grows');
        await expect(page.getByText('slowly.')).toBeVisible();
      }

      await panel.getByText('Picture', { exact: true }).click();
      await expect(panel.getByLabel('Model')).toHaveValue('painter');
      await panel.getByLabel('What to make').fill('A mossy log');
      await panel.getByRole('button', { name: 'Make picture' }).click();
      await expect(ben.page.getByRole('img', { name: 'A mossy log.png' })).toBeVisible();

      await panel.getByText('Speech', { exact: true }).click();
      await panel.getByLabel('What to say').fill('Hello');
      await panel.getByRole('button', { name: 'Speak' }).click();
      await expect(panel.getByRole('alert')).toContainText('This version of Pumas Library cannot');
      ana.problems.length = 0; // The browser logs the refusal as well.

      await panel.getByText('Text', { exact: true }).click();
      await panel.getByLabel('What to make').fill('forever');
      await panel.getByRole('button', { name: 'Write' }).click();
      await expect(ben.page.getByRole('group', { name: /Note/ })).toHaveCount(2);
      await panel.getByRole('button', { name: 'Stop' }).click();
      await expect(panel.getByRole('button', { name: 'Write' })).toBeVisible();
      await expect(panel.getByRole('alert')).toHaveCount(0);
    });
  });
}

test('a missing helper is explained', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.getByRole('button', { name: 'Generate with Pumas' }).click();
  await expect(ana.page.getByText(`--allow-origin ${APP_ORIGIN}`)).toBeVisible();
  await ana.page.getByText('Address', { exact: true }).click();
  await ana.page.getByLabel('Address of the helper').fill('http://127.0.0.1:9');
  await ana.page.getByRole('button', { name: 'Connect to Pumas' }).click();
  await expect(ana.page.getByRole('alert')).toContainText('Nothing answered');
  ana.problems.length = 0;
});
