import { expect, test, type Page } from '@playwright/test';

/** Undo for each change of the list (B1.6). */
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

/** AniList with `entries`; `writes` is what the app sends. While `broken`, it saves nothing. */
async function open(page: Page, entries: ReturnType<typeof entry>[]) {
  const anilist = { writes: [] as object[], broken: false, delay: 0 };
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
      if (anilist.broken) return route.fulfill({ status: 503, json: {} });
      if (anilist.delay) await page.waitForTimeout(anilist.delay);
      const { id, scoreRaw, ...fields } = variables;
      anilist.writes.push(variables);
      const saved = entries.find((item) => item.id === id)!;
      if (fields.status === 'COMPLETED') Object.assign(saved, { completedAt: { year: 2026, month: 12, day: 25 } });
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
  return anilist;
}

const plusOne = (page: Page, title: string) =>
  page.getByRole('button', { name: `Watched one more episode of ${title}`, exact: true });
const message = (page: Page) => page.locator('ion-toast.undo');
const undo = (page: Page) => message(page).getByRole('button', { name: 'Undo' });
const titles = (page: Page) => page.locator('.card .title').allInnerTexts();

test('takes a +1 back with one tap, and leaves the button in reach', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
  await plusOne(page, 'Alpha').click();
  await expect(message(page).getByRole('status')).toHaveText('AlphaEpisode 5 → 6');
  const button = await undo(page).boundingBox();
  expect(button!.height).toBeGreaterThanOrEqual(48);
  expect(button!.width).toBeGreaterThanOrEqual(48);
  await undo(page).click();
  await expect(page.getByText('5 / 12')).toHaveCount(2);
  await expect(message(page)).toHaveCount(0);
  await expect(plusOne(page, 'Alpha')).toBeFocused();
  await expect
    .poll(() => anilist.writes)
    .toEqual([
      { id: 100, progress: 6 },
      { id: 100, progress: 5 },
    ]);
});

test('a "Completed" and its score go back together, and the card to its old place', async ({ page }) => {
  const list = [entry(1, 'Alpha'), entry(2, 'Bravo', { progress: 11 }), entry(3, 'Charlie')];
  const anilist = await open(page, list);
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  await page.getByRole('button', { name: 'Last change', exact: true }).click();
  await page.locator('app-sort-sheet .done').click();
  await expect(page.locator('app-sort-sheet')).toBeHidden();
  expect(await titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie']);

  await plusOne(page, 'Bravo').click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  const sheet = page.locator('ion-modal.score-sheet');
  await expect(sheet.getByRole('heading', { name: 'Your score?' })).toBeVisible();
  await expect(message(page)).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Score 8', exact: true }).click();
  await expect(message(page).getByRole('status')).toHaveText('BravoMoved to Completed · Score 8');
  expect(await titles(page)).toEqual(['Alpha', 'Charlie']);

  await undo(page).click();
  await expect.poll(() => titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie']);
  await expect(page.getByText('11 / 12')).toBeVisible();
  expect(anilist.writes).toEqual([
    { id: 200, progress: 12, status: 'COMPLETED' },
    { id: 200, scoreRaw: 80 },
    {
      id: 200,
      progress: 11,
      status: 'CURRENT',
      repeat: 0,
      startedAt: { year: 2026, month: 3, day: 1 },
      completedAt: NONE,
      scoreRaw: 0,
    },
  ]);
});

test('an open card in the search: the message names the tab, and closes at the next change', async ({ page }) => {
  await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo')]);
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('a');
  await page.getByRole('button', { name: /^Alpha/ }).click();
  await page.getByRole('button', { name: 'Paused', exact: true }).click();
  await expect(message(page).getByRole('status')).toHaveText('AlphaMoved to Paused');
  await page.getByRole('button', { name: 'Score 7', exact: true }).click();
  // Never two at once: the new one waits until the old one has left.
  await expect(message(page).getByRole('status')).toHaveText('AlphaScore 7');
  await undo(page).click();
  await expect(page.locator('app-score-picker [aria-pressed="true"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Paused', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('goes away by itself after about five seconds, and the change stays', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha')]);
  await plusOne(page, 'Alpha').click();
  await expect(undo(page)).toBeVisible();
  await page.waitForTimeout(4000);
  await expect(undo(page)).toBeVisible();
  await expect(message(page)).toHaveCount(0, { timeout: 3000 });
  await expect(page.getByText('6 / 12')).toBeVisible();
  expect(anilist.writes).toHaveLength(1);
});

test('stands above a card tapped at the bottom of the screen, so the next quick tap still counts', async ({ page }) => {
  const many = Array.from({ length: 14 }, (_, i) => entry(i + 1, `Title ${String(i + 1).padStart(2, '0')}`));
  const anilist = await open(page, many);
  const button = plusOne(page, 'Title 07');
  /** Scrolls until the +1 ends this far from the bottom of the screen. */
  const place = async (fromBottom: number) => {
    await button.evaluate(async (element, room) => {
      const content = element.closest<HTMLElement & { getScrollElement(): Promise<HTMLElement> }>('ion-content')!;
      const scroller = await content.getScrollElement();
      scroller.scrollTop += element.getBoundingClientRect().bottom - (innerHeight - room);
    }, fromBottom);
    return (await button.boundingBox())!;
  };
  const tap = (at: { x: number; y: number; width: number; height: number }) =>
    page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  const screen = page.viewportSize()!.height;
  const box = async () => {
    await expect(undo(page)).toBeVisible();
    await page.waitForTimeout(300); // It has come in.
    return (await message(page).locator('.toast-wrapper').boundingBox())!;
  };

  const at = await place(20);
  await tap(at);
  const above = await box();
  expect(above.y + above.height).toBeLessThan(at.y);
  await tap(at);
  await expect(message(page).getByRole('status')).toHaveText('Title 07Episode 6 → 7');
  expect(anilist.writes.map((write) => (write as { progress: number }).progress)).toEqual([6, 7]);

  // A little higher the button is free, so the message is at the bottom as always.
  await expect(message(page)).toHaveCount(0, { timeout: 7000 });
  const higher = await place(90);
  await tap(higher);
  await expect(message(page).getByRole('status')).toHaveText('Title 07Episode 7 → 8');
  const below = await box();
  expect(below.y).toBeGreaterThan(higher.y + higher.height);
  expect(below.y + below.height).toBeGreaterThan(screen - 20);
});

test('stays on the screen when the open card moves far down a long tab', async ({ page }) => {
  const done = Array.from({ length: 30 }, (_, i) =>
    entry(i + 2, `Done ${String(i + 1).padStart(2, '0')}`, { status: 'COMPLETED', progress: 12 }),
  );
  await open(page, [entry(1, 'Zulu'), ...done]);
  await page.getByRole('button', { name: /^Zulu/ }).click();
  await page.getByRole('button', { name: 'Completed', exact: true }).click();
  await expect(page.locator('ion-segment-button').filter({ hasText: 'Completed' })).toHaveClass(/checked/);
  await expect(undo(page)).toBeInViewport({ ratio: 1 });
  await undo(page).click();
  await expect(page.getByRole('list', { name: 'Watching' }).locator('.title')).toHaveText('Zulu');
});

test('Back still closes a window that was opened before the message came', async ({ page }) => {
  await open(page, [entry(1, 'Alpha')]);
  await page.unroute('https://graphql.anilist.co/**');
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route('https://graphql.anilist.co/**', async (route) => {
    await asked;
    await route.fulfill({ json: { data: { SaveMediaListEntry: entry(1, 'Alpha', { progress: 6 }) } } });
  });
  await plusOne(page, 'Alpha').click();
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  const sheet = page.locator('app-sort-sheet');
  await expect(sheet.getByRole('heading', { name: 'Sort & filter' })).toBeFocused();
  answer();
  await expect(message(page)).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape'); // In Chrome it goes the way of Android's Back button.
  await expect(sheet).toBeHidden({ timeout: 2000 });
  await expect(undo(page)).toBeVisible();
});

test('a +1 while Undo of "Completed" is on its way asks about the last episode again', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha', { progress: 11, score: 7 })]);
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('alpha');
  await plusOne(page, 'Alpha').click();
  const question = page.locator('ion-alert').filter({ hasText: 'Mark as Completed?' });
  await question.getByRole('button', { name: 'Completed' }).click();
  await expect(question).toHaveCount(0);
  await expect(undo(page)).toBeVisible();
  anilist.delay = 1500;
  await undo(page).click();
  await expect(page.getByText('11 / 12')).toBeVisible();
  await plusOne(page, 'Alpha').click();
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Not now' }).click();
  await expect.poll(() => anilist.writes.at(-1)).toEqual({ id: 100, progress: 12, status: 'CURRENT' });
});

test('an Undo that fails says so on the card, and for a status in a window too', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha')]);
  await plusOne(page, 'Alpha').click();
  await expect(undo(page)).toBeVisible();
  anilist.broken = true;
  await undo(page).click();
  await expect(page.locator('.card-note.problem')).toContainText('Could not confirm the undo');
  await expect(page.getByText('6 / 12')).toBeVisible();
  await expect(message(page)).toHaveCount(0);

  anilist.broken = false;
  await page.getByRole('button', { name: /^Alpha/ }).click();
  await page.getByRole('button', { name: 'Dropped', exact: true }).click();
  await expect(undo(page)).toBeVisible();
  anilist.broken = true;
  await undo(page).click();
  const alert = page.locator('ion-alert');
  await expect(alert).toContainText('Could not confirm the undo');
  await expect(alert).toContainText('Alpha');
});

test('"Already watched" on What next can be taken back', async ({ page }) => {
  const anilist = await open(page, [entry(1, 'Alpha'), entry(2, 'Bravo', { status: 'PLANNING', progress: 0 })]);
  await page.getByRole('link', { name: 'What to watch next' }).click();
  const main = page.getByRole('article', { name: 'Main pick' });
  const title = (await main.getByRole('heading').innerText()).trim();
  await main.getByRole('button', { name: `Not for me: ${title}` }).click();
  await page.getByRole('button', { name: 'Already watched' }).click();
  await page.getByRole('button', { name: 'Mark Completed' }).click();
  await expect(message(page).getByRole('status')).toHaveText(`${title}Moved to Completed`);
  await expect(main.getByRole('heading')).not.toHaveText(title);
  await undo(page).click();
  await expect(main.getByRole('heading')).toHaveText(title);
  expect(anilist.writes).toHaveLength(2);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the message reads well in ${colorScheme}, and does not move under "reduce motion"`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await open(page, [entry(1, 'Alpha')]);
    await plusOne(page, 'Alpha').click();
    await expect(undo(page)).toBeVisible();
    const look = await message(page).evaluate((toast) => {
      const parts = toast.shadowRoot!;
      const wrapper = parts.querySelector('.toast-wrapper')!;
      const light = (color: string) => {
        const [r, g, b] = (color.match(/[\d.]+/g) ?? [])
          .map(Number)
          .map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const behind = light(getComputedStyle(wrapper).backgroundColor);
      const contrast = ['.toast-header', '.toast-message', '.toast-button'].map((part) => {
        const text = light(getComputedStyle(parts.querySelector(part)!).color);
        return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
      });
      const moves = wrapper.getAnimations().map((a) => a.effect!.getTiming().duration);
      return { contrast, moves };
    });
    for (const value of look.contrast) expect(value).toBeGreaterThan(4.5);
    for (const duration of look.moves) expect(duration).toBe(0);
  });
}
