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
