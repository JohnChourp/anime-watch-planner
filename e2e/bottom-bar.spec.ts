import { expect, test, type Page } from '@playwright/test';

/** The phone's bottom bar, drawn over the page from WebView 140 on: no text under Android's buttons, on any page. */
const BAR = 48;

/** The most empty space under the last text: a page that adds the bar's space twice has more. */
const ROOM = 40;

const entry = (id: number, title: string, status: string, progress = 0) => ({
  id: id * 100,
  status,
  progress,
  score: 0,
  repeat: 0,
  updatedAt: 100 + id,
  startedAt: null,
  completedAt: null,
  media: {
    id,
    format: 'TV',
    episodes: 12,
    status: 'FINISHED',
    season: 'FALL',
    seasonYear: 2020,
    title: { romaji: title, english: null },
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

const entries = [
  entry(1, 'First Show', 'CURRENT', 3),
  ...Array.from({ length: 12 }, (_, i) => entry(i + 2, `Watching Show ${i + 2}`, 'CURRENT', 1)),
  entry(20, 'Planned Show', 'PLANNING'),
];

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript((bar) => {
    localStorage.setItem(
      'capacitor-storage_anilist.token',
      JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 3600_000 }),
    );
    // What Capacitor sets on the phone.
    addEventListener('DOMContentLoaded', () =>
      document.documentElement.style.setProperty('--safe-area-inset-bottom', `${bar}px`),
    );
  }, BAR);
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection')) {
      return route.fulfill({
        json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } },
      });
    }
    const media = entries.map((e) => ({ ...e.media, id: e.media.id + 500 }));
    return route.fulfill({ json: { data: { Page: { media } } } });
  });
});

/** Scrolls the page in front to its end: how far above the bar its last text ends, and where the scrolling part ends. */
const atTheEnd = (page: Page) =>
  page.evaluate(async (bar) => {
    const content = [
      ...document.querySelectorAll<HTMLElement & { getScrollElement(): Promise<HTMLElement> }>('ion-content'),
    ]
      .filter((e) => e.checkVisibility() && !e.closest('.ion-page-hidden'))
      .at(-1)!;
    const scroll = await content.getScrollElement();
    scroll.scrollTop = scroll.scrollHeight;
    const texts = [...content.querySelectorAll('p, button, ion-button, li, a')].filter((e) => e.checkVisibility());
    const top = innerHeight - bar;
    return {
      lastText: Math.round(top - Math.max(...texts.map((e) => e.getBoundingClientRect().bottom))),
      scrollingPart: Math.round(top - scroll.getBoundingClientRect().bottom),
      scrolls: scroll.scrollHeight > scroll.clientHeight,
    };
  }, BAR);

const pages: Record<string, (page: Page, mode: string) => Promise<void>> = {
  'the list': async (page, mode) => {
    await page.goto(`/?ionic:mode=${mode}`);
    await expect(page.getByText('First Show').first()).toBeVisible();
  },
  'What next': async (page, mode) => {
    await page.goto(`/next?ionic:mode=${mode}`);
    await page.getByRole('heading', { name: /More suggestions/ }).click();
    await expect(page.getByRole('list', { name: 'More suggestions' })).toBeVisible();
  },
  'Add anime': async (page, mode) => {
    await page.goto(`/search?ionic:mode=${mode}`);
    await page.getByRole('searchbox').fill('watching');
    await expect(page.getByRole('list', { name: 'Search results' }).getByText('First Show')).toBeVisible();
  },
  'The Defer window': async (page, mode) => {
    // Low enough for the window to scroll.
    await page.setViewportSize({ width: 412, height: 420 });
    await page.goto(`/next?ionic:mode=${mode}`);
    await page
      .getByRole('article', { name: 'Main pick' })
      .getByRole('button', { name: /^Defer/ })
      .click();
    await expect(page.getByRole('list', { name: 'Your watch order' })).toBeVisible();
  },
  Rules: async (page, mode) => {
    await page.goto(`/settings?ionic:mode=${mode}`);
    await expect(page.getByRole('button', { name: 'Delete data on this phone' })).toBeVisible();
  },
};

for (const [name, open] of Object.entries(pages)) {
  test(`${name}: on Android no text passes under the bar's buttons`, async ({ page }) => {
    await open(page, 'md');
    const end = await atTheEnd(page);
    expect(end.scrolls).toBe(true);
    expect(end.scrollingPart).toBe(0);
    expect(end.lastText).toBeGreaterThanOrEqual(0);
    expect(end.lastText).toBeLessThanOrEqual(ROOM);
  });

  test(`${name}: on iOS the last line ends above the bar`, async ({ page }) => {
    await open(page, 'ios');
    const end = await atTheEnd(page);
    expect(end.scrolls).toBe(true);
    expect(end.scrollingPart).toBe(-BAR);
    expect(end.lastText).toBeGreaterThanOrEqual(0);
    expect(end.lastText).toBeLessThanOrEqual(ROOM);
  });
}
