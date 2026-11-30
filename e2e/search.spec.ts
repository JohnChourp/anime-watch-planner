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
