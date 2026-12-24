import type { Page } from '@playwright/test';
import { expect, test } from './people';

/** From 0 for black to 255 for white. */
const lightness = (page: Page, selector: string, property: 'color' | 'backgroundColor') =>
  page
    .locator(selector)
    .first()
    .evaluate((element, name) => {
      const context = document.createElement('canvas').getContext('2d')!;
      context.fillStyle = getComputedStyle(element)[name];
      context.fillRect(0, 0, 1, 1);
      const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
      return (red + green + blue) / 3;
    }, property);

test('the theme follows the system until someone chooses one', async ({ person }) => {
  const { page, ...ana } = await person('Ana');
  await page.goto('');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => lightness(page, 'body', 'backgroundColor')).toBeLessThan(60);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => lightness(page, 'body', 'backgroundColor')).toBeGreaterThan(200);

  await page.getByText('Dark', { exact: true }).click();
  await expect.poll(() => lightness(page, 'body', 'backgroundColor')).toBeLessThan(60);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
  expect(await lightness(page, 'body', 'backgroundColor')).toBeLessThan(60);
  expect(ana.problems).toEqual([]);
});

test('ink stays readable in both themes, and cancelling keeps the theme', async ({ person }) => {
  const ana = await person('Ana');
  await ana.page.emulateMedia({ colorScheme: 'light' });
  await ana.startBoard();
  await ana.page.keyboard.press('r');
  await ana.drag([500, 250], [700, 350]);
  const ink = () => lightness(ana.page, '[data-type=shape] svg', 'color');
  expect(await ink()).toBeLessThan(80);

  const settings = ana.page.getByRole('button', { name: 'Board settings' });
  await settings.click();
  await ana.page.getByText('Dark', { exact: true }).click();
  await expect.poll(ink).toBeGreaterThan(180);
  await ana.page.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(ink).toBeLessThan(80);

  await settings.click();
  await ana.page.getByText('Dark', { exact: true }).click();
  await ana.page.getByRole('button', { name: 'Save changes' }).click();
  await expect(ana.page.getByRole('dialog')).toHaveCount(0);
  expect(await ink()).toBeGreaterThan(180);
});
