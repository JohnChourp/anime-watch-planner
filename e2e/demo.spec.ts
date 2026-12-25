import { expect, test } from '@playwright/test';

/** The demo (6.4 Β): the whole app with a made-up list, for whoever has no AniList account, Google's reviewer too. */
test('the demo shows every page without an account and sends nothing to AniList', async ({ page }) => {
  const sent: string[] = [];
  await page.route(/anilist\.co/, (route) => {
    sent.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByRole('heading', { name: 'Demo list' })).toBeVisible();
  await expect(page.getByText('19 anime · updated today')).toBeVisible();

  const couriers = page.getByRole('button', { name: 'Watched one more episode of Moss Kingdom Couriers' });
  await expect(page.getByText('5 / 13')).toBeVisible();
  await couriers.click();
  await expect(page.getByText('6 / 13')).toBeVisible();

  // Sort and filters work on the made-up list too (B1.3).
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  await page.getByRole('button', { name: 'Air date', exact: true }).click();
  await page.getByRole('button', { name: 'Airing now' }).click();
  await page.getByRole('button', { name: 'Show 1 anime' }).click();
  await expect(page.locator('app-sort-sheet')).toBeHidden();
  await expect(page.getByRole('list', { name: 'Watching' }).locator('.title')).toHaveText('Midnight Ramen Detectives');
  await expect(page.locator('.sorted')).toContainText('Air date: ');
  await page.getByRole('button', { name: 'Clear filters' }).click();

  // The page of an anime has a made-up summary, and no way to AniList, which does not have it (B1.2).
  await page.getByRole('link', { name: 'About Moss Kingdom Couriers' }).click();
  await expect(page.getByText('letters are learned by heart')).toBeVisible();
  await expect(page.getByText('Demo Studio')).toBeVisible();
  await expect(page.getByText('This anime is made up for the demo.')).toBeVisible();
  await expect(page.getByText('Open in AniList')).toHaveCount(0);
  await page.getByRole('button', { name: 'List', exact: true }).click();

  await page.getByRole('link', { name: 'What to watch next' }).click();
  const main = page.getByRole('article', { name: 'Main pick' });
  await expect(main).toBeVisible();
  await expect(page.getByText('made-up demo data')).toBeVisible();
  // Deferring works and is saved on the phone, and the Rules page is open too.
  await expect(main.getByText('Moss Kingdom Couriers')).toBeVisible();
  await main.getByRole('button', { name: 'Defer' }).click();
  const sheet = page.getByRole('form', { name: 'Deferral' });
  await sheet.getByLabel('Not before').fill('2099-01-01');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(main.getByText('Moss Kingdom Couriers')).toBeHidden();
  await page.getByRole('link', { name: 'Your rules' }).click();
  await expect(page.getByRole('heading', { name: 'Your list' })).toBeVisible();
  await page.getByRole('button', { name: 'What next', exact: true }).click();
  await page.getByRole('button', { name: 'List', exact: true }).click();

  // What the list does not have is looked for in the demo, not on AniList.
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('planet');
  await page.getByText('Search the demo').click();
  await expect(page.getByRole('searchbox', { name: 'Search the demo for an anime' })).toHaveValue('planet');
  await page.getByRole('button', { name: 'Quiet Planet Radio' }).click();
  await page.getByRole('button', { name: 'Planning' }).click();
  await expect(page.getByText('In your list', { exact: true })).toBeVisible();
  await expect(page.getByText('Added to the demo list.')).toBeVisible();
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.getByText('20 anime · updated today')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('');

  await page.getByRole('button', { name: /^Moss Kingdom Couriers/ }).click();
  await page.getByRole('button', { name: 'Paused', exact: true }).click();
  await expect(page.getByText('Saved to the demo.')).toBeVisible();

  await page.getByRole('button', { name: 'Leave demo' }).click();
  await expect(page.getByRole('button', { name: 'Sign in with AniList' })).toBeVisible();
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByText('19 anime · updated today')).toBeVisible();
  await expect(page.getByText('5 / 13')).toBeVisible();
  await expect(page.getByText('By title')).toBeVisible(); // The order of the first demo is gone too.
  await page.getByRole('link', { name: 'What to watch next' }).click();
  await expect(main.getByText('Moss Kingdom Couriers')).toBeVisible(); // The deferral of the first demo is gone.

  // Deleting the data in the demo leaves the files of real accounts alone.
  await page.getByRole('link', { name: 'Your rules' }).click();
  await page.getByRole('button', { name: 'Delete data on this phone' }).click();
  await expect(page.getByText('The data of AniList accounts on this phone stays.')).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('The demo’s data was deleted.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByText('19 anime · updated today')).toBeVisible();

  // Closing the app ends the demo: nothing of it was saved as a sign-in.
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in with AniList' })).toBeVisible();
  expect(sent).toEqual([]);
});
