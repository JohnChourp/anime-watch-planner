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

test('says how much is left in each tab from the list on the device, with no AniList call (B4.2)', async ({ page }) => {
  const calls: string[] = [];
  const entry = (id: number, status: string, episodes: number, progress: number, duration: number) => ({
    id,
    status,
    progress,
    score: 0,
    repeat: 0,
    updatedAt: 100,
    startedAt: null,
    completedAt: null,
    media: {
      id: id + 100,
      format: 'TV',
      episodes,
      duration,
      status: 'FINISHED',
      season: 'FALL',
      seasonYear: 2020 + id,
      title: { romaji: `Anime ${id}`, english: null },
      coverImage: null,
      nextAiringEpisode: null,
    },
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) {
      calls.push('Viewer');
      return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    }
    expect(query).toContain('MediaListCollection');
    calls.push('list');
    const entries = [
      entry(1, 'CURRENT', 12, 4, 24),
      entry(2, 'PLANNING', 24, 0, 24),
      entry(3, 'PLANNING', 100, 0, 24),
      entry(4, 'COMPLETED', 12, 12, 24),
    ];
    return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
  });
  await page.goto('/');
  await expect(page.locator('ion-segment')).toBeVisible();
  await expect(page.locator('.backlog')).toHaveText('8 episodes left · about 3 h');

  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await expect(page.locator('.backlog')).toHaveText('124 episodes left · about 2 days');
  await page.locator('ion-segment-button', { hasText: 'Completed' }).click();
  await expect(page.locator('.backlog')).toHaveCount(0);
  expect(calls).toEqual(['Viewer', 'list']);
});
