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
  extra: {
    score?: number;
    completedAt?: object;
    genres?: string[];
    episodes?: number;
    relations?: object[];
    format?: string;
  } = {},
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
    format: extra.format ?? 'TV',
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
  await expect(page.getByText('Rules version 5')).toBeVisible();
});

test('defers the pick until a day, keeps it after a reload, and removes it again (5.7)', async ({ page }) => {
  const entries = [
    entry(1, 'Liked Show', 'COMPLETED', { score: 10, genres: ['Sports'], completedAt: date(2019, 5, 1) }),
    entry(2, 'Sports Pick', 'PLANNING', { genres: ['Sports'] }),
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
  await main.getByRole('button', { name: 'Defer' }).click();

  const sheet = page.getByRole('form', { name: 'Deferral' });
  await expect(sheet.getByRole('list', { name: 'Your watch order' })).toContainText('Sports Pick');
  const save = page.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await sheet.getByLabel('Not before').fill('2099-11-01');
  await save.click();
  await expect(sheet).toBeHidden();

  const waiting = page.getByRole('list', { name: 'Waiting' });
  await expect(waiting).toContainText('Opens 1 Nov 2099 · deferred');
  await expect(main).toBeHidden();

  await page.reload();
  await expect(waiting).toContainText('Opens 1 Nov 2099 · deferred');
  await waiting.getByRole('button', { name: 'Edit deferral of Sports Pick' }).click();
  await expect(sheet.getByLabel('Not before')).toHaveValue('2099-11-01');
  await sheet.getByRole('button', { name: 'Remove deferral' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(main.getByRole('heading', { name: 'Sports Pick' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Waiting' })).toBeHidden();
});

test('defers a suggestion from More suggestions (5.7)', async ({ page }) => {
  const entries = [1, 2, 3, 4, 5].map((id) => entry(id, `Show ${id}`, 'PLANNING'));
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    return route.fulfill({
      json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } },
    });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'What to watch next' }).click();
  await page.getByRole('heading', { name: /More suggestions/ }).click();
  const more = page.getByRole('list', { name: 'More suggestions' });
  const first = more.getByRole('button', { name: /^Defer / }).first();
  const name = ((await first.getAttribute('aria-label')) ?? '').replace('Defer ', '');
  await first.click();
  await page.getByRole('form', { name: 'Deferral' }).getByLabel('Not before').fill('2099-01-01');
  await page.getByRole('button', { name: 'Save' }).click();
  const waiting = page.getByRole('list', { name: 'Waiting' });
  await expect(waiting).toContainText(name);
  await expect(waiting).toContainText('Opens 1 Jan 2099 · deferred');
});

test('marks a side story filler: it leaves the plan for Cleanup, stays after a reload, and goes back (5.9)', async ({
  page,
}) => {
  const ova = {
    ...sequel('SIDE_STORY', 2, 'Extra OVA'),
    node: { ...sequel('SIDE_STORY', 2, 'Extra OVA').node, format: 'OVA' },
  };
  const entries = [
    entry(1, 'Main Show', 'PLANNING', { relations: [ova] }),
    entry(2, 'Extra OVA', 'PLANNING', { format: 'OVA', episodes: 2 }),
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
  await expect(main).toContainText('14 episodes');
  await main.getByRole('button', { name: 'Extra OVA: Side story, from AniList. Change' }).click();
  const picker = page.getByRole('alertdialog');
  await picker.getByRole('radio', { name: 'Filler' }).click();
  await picker.getByRole('button', { name: 'Save' }).click();

  const cleanup = page.getByRole('list', { name: 'Cleanup' });
  const openCleanup = () => page.getByRole('heading', { name: /Cleanup/ }).click();
  await expect(main).toContainText('12 episodes');
  await openCleanup();
  await expect(cleanup).toContainText('Filler, not needed (you marked it filler)');
  await page.reload();
  await openCleanup();
  await expect(cleanup).toContainText('Filler, not needed (you marked it filler)');

  await cleanup.getByRole('button', { name: 'Extra OVA: Filler, your mark. Change' }).click();
  await picker.getByRole('radio', { name: "AniList's (no mark)" }).click();
  await picker.getByRole('button', { name: 'Save' }).click();
  await expect(cleanup).toBeHidden();
  await expect(main.getByRole('button', { name: 'Extra OVA: Side story, from AniList. Change' })).toBeVisible();
});

test('turns the 2-year rule off on the Rules page, keeps it after a reload, and goes back to defaults (5.6)', async ({
  page,
}) => {
  const thisYear = new Date().getUTCFullYear();
  const entries = [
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
  await expect(page.getByRole('list', { name: 'Waiting' })).toContainText('Season Two');
  await expect(main).toBeHidden();

  await page.getByRole('link', { name: 'Your rules' }).click();
  await page.locator('ion-select', { hasText: 'Wait before the next season' }).click();
  await page.locator('ion-popover').getByRole('radio', { name: 'Off' }).click();
  await expect(page.getByRole('button', { name: /Wait before the next season.*, Off$/ })).toBeVisible();
  await page.getByRole('button', { name: 'What next' }).click();
  await expect(main.getByRole('heading', { name: 'Season Two' })).toBeVisible();
  await expect(page.getByText('Rules version 5 · your settings')).toBeVisible();

  await page.reload();
  await expect(main.getByRole('heading', { name: 'Season Two' })).toBeVisible();
  await page.getByRole('link', { name: 'Your rules' }).click();
  await page.getByRole('button', { name: 'Back to defaults' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByRole('button', { name: 'Back to defaults' })).toBeDisabled();
  await page.getByRole('button', { name: 'What next' }).click();
  await expect(page.getByRole('list', { name: 'Waiting' })).toContainText('Season Two');
  await expect(page.getByText('Rules version 5 · data from AniList')).toBeVisible();
});

test('hides a pick with "Not interested", keeps it after a reload, and brings it back with Undo (5.8)', async ({
  page,
}) => {
  const entries = [
    entry(1, 'Liked Show', 'COMPLETED', { score: 10, genres: ['Sports'] }),
    entry(2, 'Sports Pick', 'PLANNING', { genres: ['Sports'] }),
    entry(3, 'Other Pick', 'PLANNING'),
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

  await main.getByRole('button', { name: 'Not for me: Sports Pick' }).click();
  await page.locator('ion-action-sheet').getByRole('button', { name: 'Not interested' }).click();
  await expect(main.getByRole('heading', { name: 'Other Pick' })).toBeVisible();

  await page.reload();
  await expect(main.getByRole('heading', { name: 'Other Pick' })).toBeVisible();
  await page.getByText('Hidden by you').click();
  const hidden = page.getByRole('list', { name: 'Hidden by you' });
  await expect(hidden).toContainText('Sports Pick');
  await hidden.getByRole('button', { name: 'Suggest Sports Pick again' }).click();
  await expect(main.getByRole('heading', { name: 'Sports Pick' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Hidden by you' })).toBeHidden();
});
