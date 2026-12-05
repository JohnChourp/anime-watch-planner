import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('capacitor-storage_anilist.token'))
      localStorage.setItem(
        'capacitor-storage_anilist.token',
        JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 3600_000 }),
      );
  });
});

const date = (year: number, month: number, day: number) => ({ year, month, day });

const entry = (
  id: number,
  title: string,
  status: string,
  extra: { score?: number; completedAt?: object; genres?: string[]; episodes?: number; relations?: object[] } = {},
) => ({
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
    episodes: extra.episodes ?? 12,
    status: 'FINISHED',
    season: 'FALL',
    seasonYear: 2020,
    title: { romaji: title, english: null },
    coverImage: null,
    nextAiringEpisode: null,
    startDate: date(2020, 1, 1),
    relations: { edges: extra.relations ?? [] },
    genres: extra.genres ?? [],
    tags: [],
    averageScore: null,
    duration: 24,
  },
});

const sequel = (type: string, id: number, title: string) => ({
  relationType: type,
  node: {
    id,
    type: 'ANIME',
    format: 'TV',
    status: 'FINISHED',
    episodes: 12,
    title: { romaji: title, english: null },
    startDate: date(2021, 1, 1),
  },
});

test('opens "What next" from the list and shows the pick, its reasons and the Waiting list (5.5, 5.2)', async ({
  page,
}) => {
  const thisYear = new Date().getUTCFullYear();
  const entries = [
    entry(1, 'Liked Show', 'COMPLETED', { score: 10, genres: ['Sports'], completedAt: date(2019, 5, 1) }),
    entry(2, 'Sports Pick', 'PLANNING', { genres: ['Sports'] }),
    entry(3, 'Long Saga', 'PLANNING', { episodes: 60 }),
    entry(4, 'Season One', 'COMPLETED', {
      score: 9,
      completedAt: date(thisYear, 1, 1),
      relations: [sequel('SEQUEL', 5, 'Season Two')],
    }),
    entry(5, 'Season Two', 'PLANNING', { relations: [sequel('PREQUEL', 4, 'Season One')] }),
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
  await expect(main.getByText('You rate Sports 10.0 on average')).toBeVisible();
  await expect(page.getByText('A big binge')).toBeVisible();
  const waiting = page.getByRole('list', { name: 'Waiting' });
  await expect(waiting).toContainText('Season Two');
  await expect(waiting).toContainText(`Opens 1 Jan ${thisYear + 2} · 2-year rule`);
  await expect(page.getByText('Rules version 1')).toBeVisible();
});
