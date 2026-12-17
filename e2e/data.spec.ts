import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('capacitor-storage_anilist.token'))
      localStorage.setItem(
        'capacitor-storage_anilist.token',
        JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 3600_000 }),
      );
  });
});

const entry = (id: number, title: string, status: string, extra: { score?: number; completedAt?: object } = {}) => ({
  id: id * 100,
  status,
  progress: 0,
  score: extra.score ?? 0,
  repeat: 0,
  updatedAt: 100 + id,
  startedAt: null,
  completedAt: extra.completedAt ?? null,
  media: {
    id,
    format: 'TV',
    episodes: 12,
    status: 'FINISHED',
    season: 'FALL',
    seasonYear: 2020,
    title: { romaji: title, english: null },
    coverImage: null,
    nextAiringEpisode: null,
    startDate: { year: 2020, month: 1, day: 1 },
    relations: { edges: [] },
    genres: ['Sports'],
    tags: [],
    averageScore: null,
    duration: 24,
  },
});

test('exports the data on this phone to a file and imports it back, after a question (B6.1)', async ({ page }) => {
  const entries = [
    entry(1, 'Liked Show', 'COMPLETED', { score: 10, completedAt: { year: 2019, month: 5, day: 1 } }),
    entry(2, 'Sports Pick', 'PLANNING'),
  ];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    return route.fulfill({
      json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } },
    });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'What to watch next' }).click();
  const main = page.getByRole('article', { name: 'Main pick' });
  await expect(main.getByRole('heading', { name: 'Sports Pick' })).toBeVisible();

  // A deferral, so the file has something of the user's in it.
  await main.getByRole('button', { name: 'Defer' }).click();
  const sheet = page.getByRole('form', { name: 'Deferral' });
  await sheet.getByLabel('Not before').fill('2099-11-01');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('list', { name: 'Waiting' })).toContainText('Opens 1 Nov 2099 · deferred');

  await page.getByRole('link', { name: 'Your rules' }).click();
  await expect(page.getByRole('heading', { name: 'Data on this phone' })).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export to a file' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^anime-planner-\d{4}-\d{2}-\d{2}\.json$/);
  const file = JSON.parse(await readFile((await download.path()) as string, 'utf8'));
  expect(file).toMatchObject({ app: 'anime-watch-planner', exportVersion: 1, anilistUserId: 5 });
  expect(file.files.deferrals.deferrals).toEqual([{ mediaId: 2, notBefore: '2099-11-01', order: [2], skip: [] }]);
  expect(JSON.stringify(file)).not.toContain('local-test-session');

  // The same file with no deferral: an import replaces what is here.
  file.files.deferrals.deferrals = [];
  const picked = {
    name: 'anime-planner.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  };
  await page.getByLabel('Import file').setInputFiles(picked);
  const question = page.getByRole('alertdialog');
  await expect(question).toContainText('Replace your data?');
  await question.getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByRole('status')).toContainText('Imported. What was here before is kept in a copy');

  // Another account's file is refused.
  await page
    .getByLabel('Import file')
    .setInputFiles({ ...picked, buffer: Buffer.from(JSON.stringify({ ...file, anilistUserId: 6 })) });
  await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByRole('status')).toContainText('another AniList account');

  await page.goBack();
  await expect(main.getByRole('heading', { name: 'Sports Pick' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Waiting' })).toBeHidden();
});

test('deletes the data on this phone, signs out, and starts empty after the next sign-in (6.2)', async ({ page }) => {
  const entries = [
    entry(1, 'Liked Show', 'COMPLETED', { score: 10, completedAt: { year: 2019, month: 5, day: 1 } }),
    entry(2, 'Sports Pick', 'PLANNING'),
  ];
  let writes = 0;
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('mutation')) writes++;
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    return route.fulfill({
      json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } },
    });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'What to watch next' }).click();
  const main = page.getByRole('article', { name: 'Main pick' });
  await main.getByRole('button', { name: 'Defer' }).click();
  await page.getByRole('form', { name: 'Deferral' }).getByLabel('Not before').fill('2099-11-01');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('list', { name: 'Waiting' })).toContainText('deferred');

  await page.getByRole('link', { name: 'Your rules' }).click();
  const remove = page.getByRole('button', { name: 'Delete data on this phone' });
  const question = page.getByRole('alertdialog');
  await remove.click();
  await expect(question).toContainText('every AniList account on this phone');
  // Nothing of it is cut on a narrow phone, down to its last sentence.
  const message = question.locator('.alert-message');
  await expect(message).toContainText('AniList may still remember you at sign-in.');
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await message.evaluate((m) => m.scrollHeight - m.clientHeight)).toBeLessThanOrEqual(0);
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toBeHidden();
  await remove.click();
  await question.getByRole('button', { name: 'Delete' }).click();

  await expect(page.getByRole('button', { name: 'Sign in with AniList' })).toBeVisible();
  await expect(page.getByText('Your data on this phone was deleted.')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('capacitor-storage_anilist.token'))).toBeNull();
  // Nothing of the app's is left in the web version of the phone's file storage.
  const left = await page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('Disc');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('FileStorage').objectStore('FileStorage').getAllKeys();
          all.onsuccess = () => resolve(all.result.map(String));
        };
      }),
  );
  expect(left.filter((path) => /\.(json|stale|tmp)/.test(path))).toEqual([]);

  // The same account again (the test's start-up script signs in): the deferral is gone, and AniList was never written.
  await page.reload();
  await page.getByRole('link', { name: 'What to watch next' }).click();
  await expect(main.getByRole('heading', { name: 'Sports Pick' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Waiting' })).toBeHidden();
  expect(writes).toBe(0);
});
