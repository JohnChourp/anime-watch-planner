import { Directory } from '@capacitor/filesystem';
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';

/** Swipes on a card (B1.5), with real touches: right is +1, left opens the six statuses. */
const NONE = { year: null, month: null, day: null };
const entry = (n: number, title: string, values: object = {}) => ({
  id: n * 100,
  status: 'CURRENT',
  progress: 5,
  score: 0,
  repeat: 0,
  updatedAt: 1_790_000_000 - n * 86_400,
  startedAt: { year: 2026, month: 3, day: 1 },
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
    startDate: { year: 2020, month: n, day: 1 },
    relations: { edges: [] },
    genres: [],
    tags: [],
    averageScore: null,
    duration: 24,
  },
  ...values,
});
const many = () => Array.from({ length: 12 }, (_, i) => entry(i + 1, `Title ${String(i + 1).padStart(2, '0')}`));

/** AniList with `entries`; `writes` is what the app sends. While `broken` it saves nothing, `offline` it is not there. */
async function open(page: Page, entries: ReturnType<typeof entry>[]) {
  const anilist = { writes: [] as object[], broken: false, offline: false };
  await page.addInitScript(() => {
    localStorage.setItem(
      'capacitor-storage_anilist.token',
      JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 24 * 3600_000 }),
    );
    // What the hand would feel: 20 ms is the small one, twice 61 the stronger one.
    const felt: unknown[] = [];
    Object.assign(window, { felt });
    navigator.vibrate = (pattern) => felt.push(pattern) > 0;
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    if (anilist.offline) return route.abort('internetdisconnected');
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('SaveMediaListEntry')) {
      if (anilist.broken) return route.fulfill({ status: 503, json: {} });
      const { id, scoreRaw, ...fields } = variables;
      anilist.writes.push(variables);
      const saved = entries.find((item) => item.id === id)!;
      Object.assign(
        saved,
        fields,
        { updatedAt: 1_800_000_000 },
        scoreRaw === undefined ? {} : { score: scoreRaw / 10 },
      );
      return route.fulfill({ json: { data: { SaveMediaListEntry: saved } } });
    }
    return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
  });
  await page.goto('/');
  await expect(page.locator('.card-main').first()).toBeVisible();
  // The cards have come in, so a place measured now stays.
  await page.waitForFunction(() => document.getAnimations().every(({ playState }) => playState === 'finished'));
  return anilist;
}

const card = (page: Page, title: string) =>
  page.locator('app-anime-card').filter({ has: page.locator('.title').getByText(title, { exact: true }) });
const main = (page: Page, title: string) => card(page, title).locator('.card-main');
/** All of what can be swiped: the cover at its left end (B1.2), the title and +1. */
const row = (page: Page, title: string) => card(page, title).locator('.card-row');
const plus = (page: Page, title: string) =>
  page.getByRole('button', { name: `Watched one more episode of ${title}`, exact: true });
const message = (page: Page) => page.locator('ion-toast.undo');
const sheet = (page: Page) => page.locator('ion-modal.status-sheet');
const behind = (page: Page, title: string) => card(page, title).locator('.behind');
const felt = (page: Page) => page.evaluate(() => (window as unknown as { felt: unknown[] }).felt);
const half = async (page: Page, title: string) => (await card(page, title).boundingBox())!.width / 2;
/** How far the row stands from its place, in px. */
const moved = (page: Page, title: string) =>
  card(page, title)
    .locator('.front')
    .evaluate((row) => new DOMMatrix(getComputedStyle(row).transform).m41);

/** One finger, as the browser's own touches, so that scrolling and taps are the browser's too. */
async function finger(page: Page) {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  let at = { x: 0, y: 0 };
  return {
    async down(on: Locator, x?: number) {
      const box = (await on.boundingBox())!;
      at = { x: box.x + (x ?? box.width / 2), y: box.y + box.height / 2 };
      await send('touchStart', [at]);
    },
    async move(dx: number, dy = 0, steps = 8) {
      const from = at;
      for (let i = 1; i <= steps; i++) {
        at = { x: from.x + (dx * i) / steps, y: from.y + (dy * i) / steps };
        await send('touchMove', [at]);
        await page.waitForTimeout(16);
      }
    },
    up: () => send('touchEnd', []),
    cancel: () => send('touchCancel', []),
  };
}

/** `x` is where the finger goes down, from the left of `on`. */
async function swipe(page: Page, on: Locator, dx: number, x?: number, dy = 0) {
  const touch = await finger(page);
  await touch.down(on, x);
  await touch.move(dx, dy);
  await touch.up();
}

/** Long enough for a write to leave, 0.25 s after the tap, and to be answered. */
const quiet = (page: Page) => page.waitForTimeout(700);

for (const [from, x] of [
  ['title', 90],
  ['cover', 20],
] as const) {
  test(`a whole swipe to the right from the ${from} is one +1, and not a tap`, async ({ page }) => {
    const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
    await swipe(page, row(page, 'Alpha'), (await half(page, 'Alpha')) + 4, x);
    await expect(message(page).getByRole('status')).toHaveText('AlphaEpisode 5 → 6');
    await quiet(page);
    expect(anilist.writes).toEqual([{ id: 100, progress: 6 }]);
    expect(await felt(page)).toEqual([[20]]);
    await expect(main(page, 'Alpha')).toHaveAttribute('aria-expanded', 'false');
    await expect(page).toHaveURL(/\/home$/);
    expect(await moved(page, 'Alpha')).toBe(0);
    await expect(behind(page, 'Alpha')).toHaveCount(0);

    await message(page).getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => anilist.writes.at(-1)).toEqual({ id: 100, progress: 5 });
    await expect(card(page, 'Alpha').getByText('5 / 12')).toBeVisible();
  });
}

test('a shorter swipe, one pulled back, one the phone takes over and a scroll do nothing', async ({ page }) => {
  const anilist = await open(page, many());
  const title = main(page, 'Title 02');
  const whole = row(page, 'Title 02');
  const enough = (await half(page, 'Title 02')) + 30;

  await swipe(page, whole, enough - 36, 20);
  await swipe(page, whole, 36 - enough, 230);

  const touch = await finger(page);
  await touch.down(whole, 20);
  await touch.move(enough);
  await expect(behind(page, 'Title 02')).toHaveClass(/counts/);
  await touch.move(-60);
  await expect(behind(page, 'Title 02')).not.toHaveClass(/counts/);
  await touch.up();

  await touch.down(whole, 20);
  await touch.move(enough);
  await touch.cancel();
  await expect.poll(() => moved(page, 'Title 02')).toBe(0);

  const before = (await title.boundingBox())!.y;
  await swipe(page, whole, 12, 20, -160);
  await expect.poll(async () => (await title.boundingBox())!.y).toBeLessThan(before - 80);

  await quiet(page);
  expect(anilist.writes).toEqual([]);
  expect(await felt(page)).toEqual([]);
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator('.card-main[aria-expanded="true"]')).toHaveCount(0);
  await title.tap(); // A tap after a swipe is a tap.
  await expect(title).toHaveAttribute('aria-expanded', 'true');
});

test('with a mouse, where the browser makes a click of a drag too, a swipe is still not a tap', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha')]);
  const box = (await row(page, 'Alpha').boundingBox())!;
  const drag = async (from: number, dx: number) => {
    await page.mouse.move(from, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(from + dx, box.y + 40, { steps: 8 });
    await page.mouse.up();
  };
  await drag(box.x + 20, 14);
  await drag(box.x + 90, 60);
  await quiet(page);
  expect(anilist.writes).toEqual([]);
  await drag(box.x + 20, (await half(page, 'Alpha')) + 4);
  await expect.poll(() => anilist.writes).toEqual([{ id: 100, progress: 6 }]);
  await expect(main(page, 'Alpha')).toHaveAttribute('aria-expanded', 'false');
  await page.mouse.click(box.x + 90, box.y + 40);
  await expect(main(page, 'Alpha')).toHaveAttribute('aria-expanded', 'true');
});

test('the page does not scroll under a swipe, and scrolls again after it', async ({ page }) => {
  await open(page, many());
  const title = row(page, 'Title 03');
  const before = (await title.boundingBox())!.y;
  const touch = await finger(page);
  await touch.down(title, 20);
  await touch.move(60);
  await touch.move(0, -200);
  await touch.up();
  await page.waitForTimeout(300);
  expect((await title.boundingBox())!.y).toBe(before);
  await swipe(page, title, 0, 20, -160);
  await expect.poll(async () => (await title.boundingBox())!.y).toBeLessThan(before - 80);
});

test('a swipe to the right that starts on the +1 button does nothing; a tap on it still counts', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha')]);
  const touch = await finger(page);
  await touch.down(plus(page, 'Alpha'), 4);
  await touch.move(60);
  expect(await moved(page, 'Alpha')).toBe(0);
  await touch.up();
  await quiet(page);
  expect(anilist.writes).toEqual([]);
  expect(await felt(page)).toEqual([]);

  await plus(page, 'Alpha').tap();
  await expect.poll(() => anilist.writes).toEqual([{ id: 100, progress: 6 }]);
  expect(await felt(page)).toEqual([[20]]);
});

test('two swipes in a row both count, and Undo takes back the last', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha')]);
  const enough = (await half(page, 'Alpha')) + 4;
  await swipe(page, row(page, 'Alpha'), enough, 20);
  await swipe(page, row(page, 'Alpha'), enough, 20);
  await expect(card(page, 'Alpha').getByText('7 / 12')).toBeVisible();
  await expect(message(page).getByRole('status')).toHaveText('AlphaEpisode 6 → 7');
  expect(anilist.writes.at(-1)).toEqual({ id: 100, progress: 7 });
  expect(await felt(page)).toEqual([[20], [20]]);
});

test('on the last episode the swipe asks as the button does, and Completed is felt more', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha', { progress: 11, score: 7 }), entry(2, 'Bravo')]);
  const enough = (await half(page, 'Alpha')) + 4;
  await swipe(page, row(page, 'Alpha'), enough, 20);
  const question = page.locator('ion-alert').filter({ hasText: 'Mark as Completed?' });
  await expect(question).toBeVisible();
  expect(anilist.writes).toEqual([]);
  expect(await felt(page)).toEqual([[20]]);
  await question.getByRole('button', { name: 'Completed' }).click();
  await expect(message(page).getByRole('status')).toHaveText('AlphaMoved to Completed');
  expect(anilist.writes).toEqual([{ id: 100, progress: 12, status: 'COMPLETED' }]);
  expect(await felt(page)).toEqual([[20], [61], [61]]);

  // All its episodes are watched: +1 is off, and so is the swipe.
  await page.locator('ion-segment-button', { hasText: 'Completed' }).click();
  const touch = await finger(page);
  await touch.down(row(page, 'Alpha'), 20);
  await touch.move(enough);
  expect(await moved(page, 'Alpha')).toBe(0);
  await touch.up();
  await quiet(page);
  expect(anilist.writes).toHaveLength(1);
  expect(await felt(page)).toHaveLength(3);
});

test('a swipe to the left opens the statuses, and only a new one is written', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
  const enough = -(await half(page, 'Alpha')) - 4;
  // From the +1 button, where many a swipe to the left starts.
  await swipe(page, plus(page, 'Alpha'), enough);
  await expect(page.getByRole('dialog', { name: 'Watch status' })).toBeVisible();
  await expect(sheet(page).getByRole('heading', { name: 'Watch status' })).toBeFocused();
  await expect(sheet(page).getByText('Alpha')).toBeVisible();
  const choices = sheet(page).locator('[aria-pressed]');
  await expect(choices).toHaveText(['Watching', 'Planning', 'Completed', 'Rewatching', 'Paused', 'Dropped']);
  await expect(sheet(page).locator('[aria-pressed="true"]')).toHaveText('Watching');
  await sheet(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet(page)).toHaveCount(0);

  await swipe(page, row(page, 'Alpha'), enough, 230);
  await sheet(page).getByRole('button', { name: 'Watching', exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);
  await quiet(page);
  expect(anilist.writes).toEqual([]);

  await swipe(page, row(page, 'Alpha'), enough, 230);
  await sheet(page).getByRole('button', { name: 'Paused' }).click();
  await expect(message(page).getByRole('status')).toHaveText('AlphaMoved to Paused');
  await expect(page.locator('.cards')).toHaveAttribute('aria-label', 'Watching');
  await expect(page.locator('.card .title')).toHaveText(['Bravo']);
  expect(anilist.writes).toEqual([{ id: 100, status: 'PAUSED' }]);
  expect(await felt(page)).toEqual([]);
});

test('"Completed" from the sheet asks for a score, and one Undo takes both back', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
  await swipe(page, row(page, 'Alpha'), -(await half(page, 'Alpha')) - 4, 230);
  await sheet(page).getByRole('button', { name: 'Completed' }).click();
  await page.locator('ion-modal.score-sheet').getByRole('button', { name: 'Score 8', exact: true }).click();
  await expect(message(page).getByRole('status')).toHaveText('AlphaMoved to Completed · Score 8');
  await message(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.card .title')).toHaveText(['Alpha', 'Bravo']);
  expect(anilist.writes).toHaveLength(3);
  expect(anilist.writes[2]).toMatchObject({ id: 100, status: 'CURRENT', scoreRaw: 0 });
  expect(await felt(page)).toEqual([]);
});

test('a status that was not saved is said on its closed card, and can be sent again', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
  const enough = -(await half(page, 'Alpha')) - 4;
  anilist.broken = true;
  await swipe(page, row(page, 'Alpha'), enough, 230);
  await sheet(page).getByRole('button', { name: 'Dropped' }).click();
  const problem = page.getByRole('alert').filter({ hasText: 'Could not confirm the change' });
  await expect(card(page, 'Alpha').getByRole('alert')).toHaveText(/^\s*Alpha — Could not confirm the change/);
  await expect(problem).toHaveCount(1);
  // In another tab its card is not there, so the page says it, with the name.
  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await expect(problem).toHaveText(/^\s*Alpha — Could not confirm/);
  await page.locator('ion-segment-button', { hasText: /^Watching/ }).click();
  await expect(card(page, 'Alpha').getByRole('alert')).toBeVisible();
  await expect(problem).toHaveCount(1);

  anilist.broken = false;
  await swipe(page, row(page, 'Alpha'), enough, 230);
  await sheet(page).getByRole('button', { name: 'Watching', exact: true }).click();
  await expect.poll(() => anilist.writes).toEqual([{ id: 100, status: 'CURRENT' }]);
  await expect(problem).toHaveCount(0);
});

test('before the app has reached AniList the sheet opens with its choices off, and says why', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha')]);
  const saved = (directory: Directory) =>
    window.Capacitor.Plugins.Filesystem.stat({ path: 'anilist-list.json', directory }).then(
      () => true,
      () => false,
    );
  await expect.poll(() => page.evaluate(saved, Directory.LibraryNoCloud)).toBe(true);
  anilist.offline = true;
  await page.reload();
  await expect(plus(page, 'Alpha')).toBeDisabled();
  const enough = (await half(page, 'Alpha')) + 4;
  await swipe(page, row(page, 'Alpha'), enough, 20);
  await swipe(page, plus(page, 'Alpha'), -enough); // A button that is off lets the swipe through too.
  await expect(sheet(page).getByText('AniList cannot be reached yet')).toBeVisible();
  await expect(sheet(page).locator('[aria-pressed]:disabled')).toHaveCount(6);
  await sheet(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await felt(page)).toEqual([]);
  expect(anilist.writes).toEqual([]);
});

test('an open card and the results of the search swipe too', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
  const enough = (await half(page, 'Alpha')) + 4;
  await main(page, 'Alpha').tap();
  await expect(main(page, 'Alpha')).toHaveAttribute('aria-expanded', 'true');
  await swipe(page, row(page, 'Alpha'), -enough, 230);
  await sheet(page).getByRole('button', { name: 'Paused' }).click();
  // The tab follows an open card, as it does with the buttons.
  await expect(page.locator('.cards')).toHaveAttribute('aria-label', 'Paused');
  await expect(main(page, 'Alpha')).toHaveAttribute('aria-expanded', 'true');

  await page.getByRole('searchbox', { name: 'Search your list' }).fill('bravo');
  await swipe(page, row(page, 'Bravo'), enough, 20);
  await expect(card(page, 'Bravo').getByText('6 / 12')).toBeVisible();
  await expect.poll(() => anilist.writes.at(-1)).toEqual({ id: 200, progress: 6 });

  // The field does not get the focus back after the sheet: the phone would open its keyboard again.
  const field = page.getByRole('searchbox', { name: 'Search your list' });
  await field.tap();
  await swipe(page, row(page, 'Bravo'), -40, 230); // Too short, so nothing changes.
  await expect(field).toBeFocused();
  await swipe(page, row(page, 'Bravo'), -enough, 230);
  await sheet(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(field).not.toBeFocused();
});

test('under "reduce motion" the row follows the finger and is back at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, [entry(1, 'Alpha')]);
  const touch = await finger(page);
  await touch.down(row(page, 'Alpha'), 20);
  await touch.move(80);
  expect(await moved(page, 'Alpha')).toBeGreaterThan(60);
  await touch.up();
  await page.waitForTimeout(50);
  expect(await moved(page, 'Alpha')).toBe(0);
  await expect(behind(page, 'Alpha')).toHaveCount(0);
});
