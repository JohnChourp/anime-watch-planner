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

const media = (id: number, title: string) => ({
  id,
  format: 'TV',
  episodes: 28,
  status: 'FINISHED',
  season: 'FALL',
  seasonYear: 2023,
  title: { romaji: title, english: null },
  coverImage: null,
  nextAiringEpisode: null,
});

test('searches once after typing pauses and adds the chosen anime with its status', async ({ page }) => {
  const searches: string[] = [];
  const adds: unknown[] = [];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection'))
      return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [] } } } });
    if (query.includes('isAdult: false')) {
      searches.push(variables.search);
      return route.fulfill({ json: { data: { Page: { media: [media(154587, 'Sousou no Frieren')] } } } });
    }
    expect(query).toContain('SaveMediaListEntry');
    adds.push(variables);
    return route.fulfill({
      json: {
        data: {
          SaveMediaListEntry: {
            id: 900,
            status: variables.status,
            progress: 0,
            score: 0,
            repeat: 0,
            updatedAt: 200,
            startedAt: null,
            completedAt: null,
            media: media(variables.mediaId, 'Sousou no Frieren'),
          },
        },
      },
    });
  });
  await page.goto('/');
  await expect(page.getByText('Your AniList anime list is empty.')).toBeVisible();
  await page.getByRole('link', { name: 'Add anime' }).click();
  const box = page.getByRole('searchbox');
  await box.pressSequentially('frieren', { delay: 40 });
  await page.getByRole('button', { name: /Sousou no Frieren/ }).click();
  expect(searches).toEqual(['frieren']);
  await page.getByRole('button', { name: 'Planning', exact: true }).click();
  await expect(page.getByText('Added to your AniList list.')).toBeVisible();
  await expect(page.getByText('In your list')).toBeVisible();
  expect(adds).toEqual([{ mediaId: 154587, status: 'PLANNING' }]);
  // The same words again come from memory, not from AniList.
  await box.fill('');
  await box.pressSequentially('Frieren', { delay: 40 });
  await expect(page.getByText('In your list')).toBeVisible();
  expect(searches).toEqual(['frieren']);
});

test('finds an anime of the list in every tab with no AniList call, and offers AniList when nothing matches (B1.4)', async ({
  page,
}) => {
  const calls: string[] = [];
  const entry = (id: number, status: string, english: string | null, romaji: string) => ({
    id,
    status,
    progress: 1,
    score: 0,
    repeat: 0,
    updatedAt: 100,
    startedAt: null,
    completedAt: null,
    media: { ...media(id + 100, romaji), title: { romaji, english } },
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) {
      calls.push('Viewer');
      return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    }
    if (query.includes('MediaListCollection')) {
      calls.push('list');
      const entries = [
        entry(1, 'CURRENT', 'Frieren: Beyond Journey’s End', 'Sousou no Frieren'),
        entry(2, 'PLANNING', null, 'Frieren no Mahou'),
        entry(3, 'COMPLETED', 'Re:ZERO -Starting Life in Another World-', 'Re:Zero kara Hajimeru Isekai Seikatsu'),
      ];
      return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
    }
    expect(query).toContain('isAdult: false');
    calls.push(`search ${variables.search}`);
    return route.fulfill({ json: { data: { Page: { media: [media(20, 'Naruto')] } } } });
  });
  await page.goto('/');
  await expect(page.locator('ion-segment')).toBeVisible();
  expect(calls).toEqual(['Viewer', 'list']);

  const box = page.getByRole('search', { name: 'Search your list' }).getByRole('searchbox');
  await box.pressSequentially('frie', { delay: 40 });
  const results = page.getByRole('list', { name: 'Search results' });
  await expect(results.locator('.title')).toHaveText(['Frieren no Mahou', 'Frieren: Beyond Journey’s End']);
  await expect(results.locator('.order')).toHaveText(['Planning', 'Watching']);
  await expect(page.locator('ion-segment')).toHaveCount(0);
  expect(calls).toEqual(['Viewer', 'list']);

  await box.fill('');
  await expect(page.locator('ion-segment')).toBeVisible();
  await box.pressSequentially('naruto', { delay: 40 });
  await expect(page.getByText('Nothing in your list matches “naruto”.')).toBeVisible();
  expect(calls).toEqual(['Viewer', 'list']);
  await expect(page.getByRole('list', { name: 'Search results' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Search AniList' }).click();
  await expect(page.getByRole('search', { name: 'Search AniList for an anime' }).getByRole('searchbox')).toHaveValue(
    'naruto',
  );
  await expect(page.getByRole('button', { name: /Naruto/ })).toBeVisible();
  expect(calls).toEqual(['Viewer', 'list', 'search naruto']);
});
