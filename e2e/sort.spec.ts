import { expect, test, type Page } from '@playwright/test';

/** Sort and filters on each tab (B1.3): from the list on the device, with no AniList call. */
const DAY = 86_400;
const media = (id: number, title: string, more: object = {}) => ({
  id,
  format: 'TV',
  episodes: 12,
  status: 'FINISHED',
  season: 'FALL',
  seasonYear: 2020 + id,
  title: { romaji: title, english: null },
  coverImage: null,
  nextAiringEpisode: null,
  startDate: { year: 2020 + id, month: id, day: 1 },
  relations: { edges: [] as object[] },
  genres: ['Drama'],
  tags: [],
  averageScore: null,
  duration: 24,
  ...more,
});
const relation = (relationType: string, id: number, title: string) => ({
  relationType,
  node: { ...media(id, title), type: 'ANIME', relations: undefined },
});
const entry = (updatedDaysAgo: number, anime: ReturnType<typeof media>, score = 0) => ({
  id: anime.id * 100,
  status: 'CURRENT',
  progress: 1,
  score,
  repeat: 0,
  updatedAt: Math.round(Date.now() / 1000) - updatedDaysAgo * DAY,
  startedAt: null,
  completedAt: null,
  media: anime,
});

/** AniList with a list of five in Watching; `calls` is what the app asks, `changed` what changes there meanwhile. */
async function open(page: Page) {
  const entries = [
    entry(5, media(1, 'Alpha', { relations: { edges: [relation('SEQUEL', 2, 'Alpha Two')] } }), 9),
    entry(3, media(2, 'Alpha Two', { relations: { edges: [relation('PREQUEL', 1, 'Alpha')] } })),
    entry(2, media(3, 'Bravo', { format: 'MOVIE', episodes: 1, genres: ['Comedy'] }), 7),
    entry(4, media(4, 'Charlie', { status: 'RELEASING', genres: ['Comedy', 'Drama'] })),
    entry(6, media(5, 'Delta', { startDate: { year: 2021, month: null, day: null } })),
  ];
  const calls: string[] = [];
  const changed: object[] = [];
  await page.addInitScript(() => {
    localStorage.setItem(
      'capacitor-storage_anilist.token',
      JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 24 * 3600_000 }),
    );
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('SaveMediaListEntry')) {
      calls.push('save');
      const { id, ...fields } = variables;
      const saved = { ...entries.find((e) => e.id === id), ...fields, updatedAt: Math.round(Date.now() / 1000) };
      return route.fulfill({ json: { data: { SaveMediaListEntry: saved } } });
    }
    if (query.includes('mediaList(')) {
      calls.push('changes');
      return route.fulfill({ json: { data: { Page: { pageInfo: { hasNextPage: false }, mediaList: changed } } } });
    }
    calls.push('list');
    return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
  });
  await page.goto('/');
  await expect(titles(page).first()).toBeVisible();
  return { calls, changed, entries };
}

const titles = (page: Page) => page.getByRole('list', { name: 'Watching' }).locator('.title');
const sheet = (page: Page) => page.locator('app-sort-sheet');
async function choose(page: Page, ...names: string[]) {
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  for (const name of names) await sheet(page).getByRole('button', { name, exact: true }).click();
  await sheet(page)
    .getByRole('button', { name: /^(Done|Show \d+ anime)$/ })
    .click();
  await expect(sheet(page)).toBeHidden();
}
/** The phone puts the app away, or brings it back, as Capacitor sees it in a browser. */
const away = (page: Page, hidden: boolean) =>
  page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

test('sorts a tab, holds the cards still after a +1, and remembers the order', async ({ page }) => {
  const { calls } = await open(page);
  await expect(titles(page)).toHaveText(['Alpha', 'Alpha Two', 'Bravo', 'Charlie', 'Delta']);
  await expect(page.getByRole('heading', { name: 'Alpha', exact: true })).toBeVisible();

  await choose(page, 'Air date');
  await expect(titles(page)).toHaveText(['Charlie', 'Bravo', 'Alpha Two', 'Alpha', 'Delta']);
  await expect(page.locator('.sorted').last()).toHaveText('Air date: 2021');
  await choose(page, 'Your score');
  await expect(titles(page)).toHaveText(['Alpha', 'Bravo', 'Alpha Two', 'Charlie', 'Delta']);
  await choose(page, 'Last change');
  await expect(titles(page)).toHaveText(['Bravo', 'Alpha Two', 'Charlie', 'Alpha', 'Delta']);
  await expect(page.getByRole('heading', { name: 'Alpha', exact: true })).toHaveCount(0);
  expect(calls).toEqual(['list']);

  const again = page.getByRole('button', { name: 'List updated · Sort again' });
  await expect(again).toBeHidden();
  const charlie = page.getByRole('button', { name: 'Watched one more episode of Charlie' });
  const before = await charlie.boundingBox();
  await charlie.click();
  await expect(again).toBeVisible();
  await expect(page.getByText('2 / 12')).toBeVisible();
  expect(await charlie.boundingBox()).toEqual(before); // Not one pixel, also with the new line on the page.
  await expect(titles(page)).toHaveText(['Bravo', 'Alpha Two', 'Charlie', 'Alpha', 'Delta']);
  await again.click();
  await expect(titles(page)).toHaveText(['Charlie', 'Bravo', 'Alpha Two', 'Alpha', 'Delta']);
  await expect(again).toBeHidden();
  expect(calls).toEqual(['list', 'save']);

  await page.reload();
  await expect(page.getByText('By last change')).toBeVisible();
  await expect(titles(page)).toHaveText(['Charlie', 'Bravo', 'Alpha Two', 'Alpha', 'Delta']);
});

test('filters a tab, and never keeps a filter after the app closes', async ({ page }) => {
  const { calls } = await open(page);
  await choose(page, 'TV');
  await expect(titles(page)).toHaveText(['Alpha', 'Alpha Two', 'Charlie', 'Delta']);
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  await sheet(page).getByLabel('Genre').selectOption('Comedy');
  await sheet(page).getByRole('button', { name: 'Show 1 anime' }).click();
  await expect(sheet(page)).toBeHidden();
  await expect(titles(page)).toHaveText(['Charlie']);
  await expect(page.getByText('1 of 5 · TV, Comedy')).toBeVisible();
  await expect(page.getByText('11 episodes left')).toBeVisible();

  // The search looks in the whole list.
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('bravo');
  await expect(page.getByRole('list', { name: 'Search results' }).locator('.title')).toHaveText(['Bravo']);
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('');

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(titles(page)).toHaveCount(5);
  await choose(page, 'Airing now');
  await expect(titles(page)).toHaveText(['Charlie']);
  expect(calls).toEqual(['list']);
  await page.reload();
  await expect(titles(page)).toHaveCount(5);
});

test('after a short time away the filter stays and no card moves for what AniList answers; after an hour it is gone', async ({
  page,
}) => {
  await page.clock.install();
  const { calls, changed, entries } = await open(page);
  await choose(page, 'Last change', 'TV');
  await expect(titles(page)).toHaveText(['Alpha Two', 'Charlie', 'Alpha', 'Delta']);

  await away(page, true);
  await page.clock.fastForward('20:00');
  changed.push({ ...entries[0], progress: 5, updatedAt: Math.round(Date.now() / 1000) + 1200 });
  await away(page, false);
  await expect(page.getByText('5 / 12')).toBeVisible();
  expect(calls).toEqual(['list', 'changes']);
  await expect(titles(page)).toHaveText(['Alpha Two', 'Charlie', 'Alpha', 'Delta']);
  await expect(page.getByRole('button', { name: 'List updated · Sort again' })).toBeVisible();

  // A network that comes back asks AniList too, and moves no card either.
  await page.clock.fastForward('15:00');
  changed.push({ ...entries[4], progress: 7, updatedAt: Math.round(Date.now() / 1000) + 2400 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('7 / 12')).toBeVisible();
  expect(calls).toEqual(['list', 'changes', 'changes']);
  await expect(titles(page)).toHaveText(['Alpha Two', 'Charlie', 'Alpha', 'Delta']);

  await away(page, true);
  await page.clock.fastForward('01:00:01');
  await away(page, false);
  await expect(titles(page)).toHaveText(['Delta', 'Alpha', 'Bravo', 'Alpha Two', 'Charlie']);
  await expect(page.getByText('By last change')).toBeVisible();
});
