import { expect, test, type Page } from '@playwright/test';

/** The page of one anime (B1.2): what the phone has at once, the summary with one call to AniList. */
const NONE = { year: null, month: null, day: null };
const entry = (n: number, title: string, values: object = {}) => ({
  id: n * 100,
  status: 'PLANNING',
  progress: 0,
  score: 0,
  repeat: 0,
  updatedAt: 1_790_000_000 - n * 86_400,
  startedAt: NONE,
  completedAt: NONE,
  media: {
    id: n,
    format: 'TV',
    episodes: 12,
    status: 'FINISHED',
    season: 'FALL',
    seasonYear: 2020,
    title: { romaji: title, english: null },
    coverImage: null,
    nextAiringEpisode: null,
    startDate: { year: 2020, month: 10, day: n },
    relations: { edges: [] },
    genres: ['Adventure', 'Drama'],
    tags: [],
    averageScore: 84,
    duration: 24,
  },
  ...values,
});
const LONG = `${'The ship comes in with nobody on board and every lamp still burning. '.repeat(9)}<br>\n<br>\n<i>The end.</i>`;

/** AniList with `entries`. `asked` has the ids of the details it was asked for; while `offline` it is not there. */
async function open(page: Page, entries: ReturnType<typeof entry>[], summaries: Record<number, string> = {}) {
  const anilist = { asked: [] as number[], writes: [] as object[], offline: false, ended: false, delay: 0 };
  await page.addInitScript(() => {
    localStorage.setItem(
      'capacitor-storage_anilist.token',
      JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 24 * 3600_000 }),
    );
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Media(id')) anilist.asked.push(variables.id);
    if (anilist.offline) return route.abort('internetdisconnected');
    if (anilist.ended) return route.fulfill({ status: 401, json: {} });
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('Media(id')) {
      if (anilist.delay) await page.waitForTimeout(anilist.delay);
      const Media = {
        id: variables.id,
        description: summaries[variables.id] ?? LONG,
        endDate: { year: 2020, month: 12, day: 24 },
        studios: { nodes: [{ name: 'Madhouse' }] },
      };
      return route.fulfill({ json: { data: { Media } } });
    }
    if (query.includes('SaveMediaListEntry')) {
      const { id, ...fields } = variables;
      anilist.writes.push(variables);
      const saved = entries.find((item) => item.id === id)!;
      Object.assign(saved, fields, { updatedAt: 1_800_000_000 });
      return route.fulfill({ json: { data: { SaveMediaListEntry: saved } } });
    }
    return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
  });
  await page.goto('/');
  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await expect(page.locator('.card-main').first()).toBeVisible();
  return anilist;
}

const cover = (page: Page, title: string) => page.getByRole('link', { name: `About ${title}`, exact: true });
const details = (page: Page) => page.locator('app-details');
const back = (page: Page) => details(page).getByRole('button', { name: 'List', exact: true });
const summary = (page: Page) => details(page).locator('.summary');

test('the cover opens the page and the title still opens the card; one call for each anime', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
  await page.locator('.card-main', { hasText: 'Alpha' }).click();
  await expect(page.locator('app-home').getByRole('button', { name: 'Score 10' })).toBeVisible();
  await page.locator('.card-main', { hasText: 'Alpha' }).click();
  expect(anilist.asked).toEqual([]);

  await cover(page, 'Alpha').click();
  await expect(page).toHaveURL(/\/anime\/1$/);
  await expect(details(page).getByRole('heading', { name: 'Alpha', level: 1 })).toBeFocused();
  await expect(details(page).getByText('TV · 12 episodes · 24 min')).toBeVisible();
  await expect(details(page).getByText('Fall 2020 · Finished')).toBeVisible();
  await expect(summary(page)).toContainText('every lamp still burning');
  await expect(details(page).getByText('Madhouse')).toBeVisible();
  await expect(details(page).getByText('1 Oct 2020 – 24 Dec 2020')).toBeVisible();
  await back(page).click();
  await expect(details(page)).toHaveCount(0);

  await cover(page, 'Alpha').click();
  await expect(summary(page)).toContainText('every lamp still burning');
  await back(page).click();
  await expect(details(page)).toHaveCount(0);
  expect(anilist.asked).toEqual([1]);
  await cover(page, 'Bravo').click();
  await expect(details(page).getByRole('heading', { name: 'Bravo' })).toBeVisible();
  await expect.poll(() => anilist.asked).toEqual([1, 2]);
});

test('a long summary shows 5 lines and the rest with More; a short one has no More', async ({ page }) => {
  await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')], { 2: 'An elf.' });
  await cover(page, 'Alpha').click();
  const text = summary(page).locator('.text');
  const lines = () =>
    text.evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)));
  await expect(summary(page).getByRole('button', { name: 'More' })).toBeVisible();
  expect(await lines()).toBe(5);
  await summary(page).getByRole('button', { name: 'More' }).click();
  await expect.poll(lines).toBeGreaterThan(8);
  await expect(text).toHaveText(/burning\.\s+The end\.$/);
  await expect(text).not.toContainText('<');
  await summary(page).getByRole('button', { name: 'Less' }).click();
  await expect.poll(lines).toBe(5);
  await back(page).click();
  await cover(page, 'Bravo').click();
  await expect(summary(page)).toHaveText('An elf.');
});

test('nothing moves when the summary comes, and none of it is a second call', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha')]);
  anilist.delay = 1500;
  await cover(page, 'Alpha').click();
  await expect(summary(page).getByRole('status')).toHaveText('Loading the summary…');
  /** From the top of the page's own content, as the page may still be coming in. The card has a way in of its own. */
  const places = () =>
    details(page)
      .locator('h2, dt, ion-button')
      .evaluateAll((all) => {
        const top = all[0].closest('article')!.getBoundingClientRect().top;
        return all.map((e) => Math.round(e.getBoundingClientRect().top - top));
      });
  const before = await places();
  await back(page).click(); // Away and back again while the call is on its way.
  await expect(details(page)).toHaveCount(0);
  await cover(page, 'Alpha').click();
  await expect(summary(page).getByRole('button', { name: 'More' })).toBeVisible();
  expect(await places()).toEqual(before);
  expect(anilist.asked).toEqual([1]);
});

test('without a connection the page has what the phone has, and asks again only on Try again', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha')]);
  anilist.offline = true;
  await cover(page, 'Alpha').click();
  await expect(summary(page)).toContainText('Check your connection and try again.');
  await expect(details(page).getByText('Adventure, Drama')).toBeVisible();
  await expect(details(page).getByText('84%')).toBeVisible();
  await page.waitForTimeout(1000);
  expect(anilist.asked).toEqual([1]);
  anilist.offline = false;
  await summary(page).getByRole('button', { name: 'Try again' }).click();
  await expect(summary(page)).toBeFocused(); // The button goes away, and a screen reader would lose its place.
  await expect(summary(page)).toContainText('every lamp still burning');
  expect(anilist.asked).toEqual([1, 1]);
});

test('the strip between the cover and the title opens the card, as before', async ({ page }) => {
  await open(page, [entry(1, 'Alpha')]);
  const box = (await cover(page, 'Alpha').boundingBox())!;
  await page.mouse.click(box.x + box.width + 6, box.y + box.height / 2);
  await expect(page.locator('.card-main')).toHaveAttribute('aria-expanded', 'true');
});

test('an ended session is said on the page, not that the anime is missing', async ({ page }) => {
  const movie = entry(1, 'Alpha');
  movie.media.episodes = 1;
  const anilist = await open(page, [movie, entry(2, 'Bravo')]);
  await cover(page, 'Alpha').click();
  await expect(details(page).getByText('0 / 1 episode', { exact: true })).toBeVisible();
  await back(page).click();
  await expect(details(page)).toHaveCount(0);
  anilist.ended = true;
  await cover(page, 'Bravo').click();
  await expect(details(page).getByText('Your AniList session has ended. Please sign in again.')).toBeVisible();
});

test('its buttons are those of the open card, with Undo, and the list has the change', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
  await cover(page, 'Alpha').click();
  const count = details(page).getByText('/ 12 episodes');
  await expect(count).toHaveText('0 / 12 episodes');
  await details(page).getByRole('button', { name: 'Watched one more episode of Alpha' }).click();
  await expect(count).toHaveText('1 / 12 episodes');
  const message = page.locator('ion-toast.undo');
  await expect(message.getByRole('status')).toHaveText('AlphaEpisode 0 → 1');
  await message.getByRole('button', { name: 'Undo' }).click();
  await expect(count).toHaveText('0 / 12 episodes');
  await details(page).getByRole('button', { name: 'Watching', exact: true }).click();
  await expect(message.getByRole('status')).toHaveText('AlphaMoved to Watching');
  await expect(details(page).getByRole('button', { name: 'Watching', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(anilist.writes).toEqual([
    { id: 100, progress: 1 },
    { id: 100, progress: 0 },
    { id: 100, status: 'CURRENT' },
  ]);
  await back(page).click();
  await expect(page.locator('app-home .title')).toHaveText(['Bravo']);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the page fits a narrow phone with large text in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const long = 'Honzuki no Gekokujou: Shisho ni Naru Tame ni wa Shudan wo Erandeiraremasen';
    await open(page, [entry(1, long)]);
    await cover(page, long).click();
    await expect(summary(page).getByRole('button', { name: 'More' })).toBeVisible();
    await page.addStyleTag({ content: 'html { font-size: 200% }' });
    const wide = await details(page)
      .locator('ion-content *')
      .evaluateAll((all) =>
        all.filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > 320.5).map((e) => e.tagName),
      );
    expect(wide).toEqual([]);
  });
}
