import { expect, test, type Page } from '@playwright/test';

/** A long tab (B7.4): only the cards near the screen are laid out, and the user never notices. */
const NONE = { year: null, month: null, day: null };
const LONG = ' and the very long name of a season that takes three lines on a phone, as some of them do';
const entry = (n: number) => ({
  id: n * 100,
  status: 'CURRENT',
  progress: 5,
  score: 8,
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
    // Cards of different heights: where a guess is wrong, the list would jump.
    title: { romaji: `Title ${String(n).padStart(3, '0')}${n % 3 ? '' : LONG}`, english: null },
    coverImage: null,
    nextAiringEpisode: null,
    startDate: { year: 2020, month: 1, day: 1 },
    relations: { edges: [] },
    genres: [],
    tags: [],
    averageScore: null,
    duration: 24,
  },
});

async function open(page: Page) {
  const entries = Array.from({ length: 200 }, (_, i) => entry(i + 1));
  await page.addInitScript(() => {
    localStorage.setItem(
      'capacitor-storage_anilist.token',
      JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 24 * 3600_000 }),
    );
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('Media(id')) {
      const Media = { id: variables.id, description: 'A ship.', endDate: NONE, studios: { nodes: [] } };
      return route.fulfill({ json: { data: { Media } } });
    }
    return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
  });
  await page.goto('/');
  await expect(page.locator('app-home app-anime-card')).toHaveCount(200);
  await page.waitForFunction(() => document.getAnimations().every(({ playState }) => playState === 'finished'));
}

const details = (page: Page) => page.locator('app-details');
/** Scrolls the list by `dy` and says how far a card that was on the screen has moved, frame after frame. */
const scroll = (page: Page, dy: number, steps: number) =>
  page.evaluate(
    async ([by, times]) => {
      const scroller = await (
        document.querySelector('app-home ion-content') as unknown as { getScrollElement(): Promise<HTMLElement> }
      ).getScrollElement();
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      let worst = 0;
      for (let i = 0; i < times; i++) {
        const card = [...document.querySelectorAll('app-home app-anime-card')].find((el) => {
          const { top } = el.getBoundingClientRect();
          return by > 0 ? top > 400 : top > 200;
        })!;
        const before = card.getBoundingClientRect().top;
        const from = scroller.scrollTop;
        scroller.scrollTop += by;
        const asked = Math.min(Math.max(from + by, 0), scroller.scrollHeight - scroller.clientHeight) - from;
        await frame();
        await frame();
        worst = Math.max(worst, Math.abs(card.getBoundingClientRect().top - (before - asked)));
      }
      return { worst, at: scroller.scrollTop };
    },
    [dy, steps],
  );

/** The browser may hide a wrong height by scrolling along; not every one does. */
const noHelp = (page: Page) =>
  page
    .locator('app-home ion-content')
    .evaluate((el) =>
      (el as unknown as { getScrollElement(): Promise<HTMLElement> })
        .getScrollElement()
        .then((scroller) => void (scroller.style.overflowAnchor = 'none')),
    );

test('only the cards near the screen are laid out', async ({ page }) => {
  await open(page);
  const drawn = () =>
    page
      .locator('app-home app-anime-card .card-row')
      .evaluateAll((rows) => rows.filter((row) => row.checkVisibility({ contentVisibilityAuto: true })).length);
  expect(await drawn()).toBeGreaterThan(5);
  expect(await drawn()).toBeLessThan(60);
});

test('the list does not jump while it is scrolled, also over cards that were never on the screen', async ({ page }) => {
  await open(page);
  await noHelp(page);
  const down = await scroll(page, 300, 10);
  expect(down.at).toBeGreaterThan(2500);
  expect(down.worst).toBeLessThan(2);
  await scroll(page, 100_000, 1);
  expect((await scroll(page, -300, 70)).worst).toBeLessThan(2);
  // The search still finds a card that was never on the screen.
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('title 199');
  await expect(page.locator('app-home app-anime-card')).toHaveCount(1);
});

test('a phone that is turned gets the new heights', async ({ page }) => {
  await open(page);
  await noHelp(page);
  await page.setViewportSize({ width: 300, height: 700 });
  await expect(page.locator('app-home app-anime-card.known')).toHaveCount(200);
  await scroll(page, 100_000, 1);
  expect((await scroll(page, -300, 40)).worst).toBeLessThan(2);
});

test('a card that changes off the screen gets its new height', async ({ page }) => {
  await open(page);
  await noHelp(page);
  const first = page.locator('app-home .card-main').nth(2);
  await first.click();
  await scroll(page, 700, 12);
  // Another card is opened, so the one far above closes, and what is on the screen slides up.
  const slides = await page.evaluate(async () => {
    const cards = [...document.querySelectorAll<HTMLElement>('app-home app-anime-card')];
    const card = cards.find((el) => el.getBoundingClientRect().top > 300)!;
    const button = card.querySelector<HTMLElement>('.card-main')!;
    button.focus({ preventScroll: true }); // As a tap does: a card with the focus in it is never left out.
    button.click();
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    return card.getAnimations().length;
  });
  expect(slides).toBe(1);
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await page.waitForFunction(() => document.getAnimations().every(({ playState }) => playState === 'finished'));
  expect((await scroll(page, -300, 30)).worst).toBeLessThan(2);
});

test('whatever changes a card, its height is measured again', async ({ page }) => {
  await open(page);
  await noHelp(page);
  const card = page.locator('app-home app-anime-card').nth(2);
  const grow = () => card.locator('.title').evaluate((title) => title.append(' and more words'.repeat(20)));
  await scroll(page, 700, 12);
  await grow();
  expect((await scroll(page, -300, 30)).worst).toBeLessThan(2);
  // While another page is open there is nothing to measure, so on the way back the card is laid out as it is.
  await page.getByRole('link', { name: 'About Title 001', exact: true }).click();
  await expect(page.locator('app-home')).toBeHidden();
  await expect(card).toHaveClass(/known/);
  await grow();
  await expect(card).not.toHaveClass(/known/);
  await details(page).getByRole('button', { name: 'List', exact: true }).click();
  await expect(card).toHaveClass(/known/);
});

test('the heights are known again after the phone was turned on another page', async ({ page }) => {
  await open(page);
  await page.getByRole('link', { name: 'About Title 001', exact: true }).click();
  await expect(details(page).getByRole('button', { name: 'List', exact: true })).toBeVisible();
  await expect(page.locator('app-home')).toBeHidden();
  await page.setViewportSize({ width: 300, height: 700 });
  await expect(page.locator('app-home app-anime-card.known')).toHaveCount(0);
  await details(page).getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.locator('app-home app-anime-card.known')).toHaveCount(200);
});

test('back on a scrolled list everything is where it was, and the cover lands on its card', async ({ page }) => {
  await open(page);
  // An open card far above keeps its place too.
  await page.locator('app-home .card-main').nth(2).click();
  await scroll(page, 700, 12);
  const cover = page.getByRole('link', { name: 'About Title 070', exact: true });
  await cover.scrollIntoViewIfNeeded();
  const before = (await cover.boundingBox())!;
  await cover.click();
  await page.waitForFunction(() => {
    const page = document.querySelector<HTMLElement>('app-details:not(.ion-page-invisible)');
    return page?.style.pointerEvents === '' && !document.querySelector('ion-router-outlet > .cover');
  });
  // Where the cover that flies back ends.
  const landing = page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const look = () => {
          const copy = document.querySelector('ion-router-outlet > .cover');
          const [animation] = copy?.getAnimations() ?? [];
          if (!copy || !animation) return requestAnimationFrame(look);
          animation.currentTime = Number(animation.effect!.getComputedTiming().duration) - 0.01;
          resolve(copy.getBoundingClientRect().top);
        };
        look();
      }),
  );
  await details(page).getByRole('button', { name: 'List', exact: true }).click();
  expect(Math.abs((await landing) - before.y)).toBeLessThan(1);
  await expect(details(page)).toHaveCount(0);
  expect(Math.abs((await cover.boundingBox())!.y - before.y)).toBeLessThan(1);
});
