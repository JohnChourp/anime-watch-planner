import { expect, test, type Page } from '@playwright/test';

/** What B7.3 and B7.1 brought: names for screen readers, controls big enough to tap, text that reads in both themes. */
const relation = (type: string, id: number, title: string, format = 'TV') => ({
  relationType: type,
  node: {
    id,
    type: 'ANIME',
    format,
    status: 'FINISHED',
    episodes: 12,
    title: { romaji: title, english: null },
    startDate: { year: 2021, month: 1, day: 1 },
  },
});

const entry = (id: number, title: string, status: string, progress = 0, edges: object[] = []) => ({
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
    startDate: { year: 2020 + (id === 3 ? 2 : 0), month: 1, day: 1 },
    relations: { edges },
    genres: [],
    tags: [],
    averageScore: null,
    duration: 24,
  },
});

/** The main pick has a part that is not in the list, so the page shows its smallest and palest texts. */
const entries = [
  entry(1, 'First Part', 'CURRENT', 11, [relation('SEQUEL', 2, 'Middle Part'), relation('SEQUEL', 3, 'Last Part')]),
  entry(3, 'Last Part', 'PLANNING', 0, [relation('PREQUEL', 2, 'Middle Part')]),
  entry(4, 'Other Show', 'PLANNING'),
  entry(5, 'Third Show', 'PLANNING'),
];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'capacitor-storage_anilist.token',
      JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 3600_000 }),
    );
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('SaveMediaListEntry')) {
      const { id, ...fields } = variables;
      return route.fulfill({
        json: { data: { SaveMediaListEntry: { ...entries.find((e) => e.id === id), ...fields } } },
      });
    }
    return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
  });
});

/** The visible controls of the page in front that are under `min` in height or width. The role tag has its own area. */
const smallControls = (page: Page, min: number) =>
  page.evaluate((least) => {
    const controls =
      'ion-button, ion-back-button, ion-segment-button, button:not(.role), label.skip, ion-searchbar input';
    return [...document.querySelectorAll<HTMLElement>(controls)]
      .filter((e) => e.checkVisibility() && !e.closest('.ion-page-hidden') && e.getBoundingClientRect().width > 0)
      .map((e) => ({ name: e.getAttribute('aria-label') ?? e.innerText, box: e.getBoundingClientRect() }))
      .filter(({ box }) => box.height < least - 0.5 || box.width < least - 0.5)
      .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`);
  }, min);

/** The visible texts under `selector` whose contrast with what is behind them is under 4.5 (WCAG AA for small text). */
const paleTexts = (page: Page, selector: string, background: readonly number[]) =>
  page.evaluate(
    ([within, pageColor]) => {
      const rgb = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
      const light = (color: readonly number[]) => {
        const [r, g, b] = color.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const behind = (element: Element | null): readonly number[] => {
        for (let e = element; e; e = e.parentElement) {
          const color = rgb(getComputedStyle(e).backgroundColor);
          if (color.length === 3) return color;
        }
        return pageColor;
      };
      return [...document.querySelectorAll(`${within} *`)]
        .filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))
        .map((e) => {
          const [a, b] = [light(rgb(getComputedStyle(e).color).slice(0, 3)), light(behind(e))];
          return {
            text: e.textContent?.trim().slice(0, 30),
            contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
          };
        })
        .filter(({ contrast }) => contrast < 4.5)
        .map(({ text, contrast }) => `${text} ${contrast.toFixed(2)}`);
    },
    [selector, [...background]] as const,
  );

test('each Defer button, Skip box, window and search field says what it is about', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('searchbox', { name: 'Search your list' })).toBeVisible();
  await page.getByRole('link', { name: 'What to watch next' }).click();
  const main = page.getByRole('article', { name: 'Main pick' });
  await expect(
    page
      .getByRole('list')
      .getByRole('button', { name: /^Defer .+/ })
      .first(),
  ).toBeVisible();
  await main.getByRole('button', { name: 'Defer First Part', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Deferral' });
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Skip Middle Part' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toBeHidden();

  await page.goto('/search');
  await expect(page.getByRole('searchbox', { name: 'Search AniList for an anime' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'Watched one more episode of First Part' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  await expect(page.getByRole('dialog', { name: 'Your score?' })).toBeVisible();
});

test('a page and a window that open put a screen reader on their title', async ({ page }) => {
  const focused = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      return `${active?.getAttribute('role') ?? active?.tagName} ${active?.textContent?.trim()}`;
    });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect.poll(focused).toBe('heading Anime Planner');
  await page.getByRole('link', { name: 'What to watch next' }).click();
  await expect.poll(focused).toBe('heading What next');
  await page.getByRole('button', { name: 'Defer First Part', exact: true }).first().click();
  await expect.poll(focused).toBe('heading Defer');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Defer First Part', exact: true }).first()).toBeFocused();
  await page.getByRole('link', { name: 'Your rules' }).click();
  await expect.poll(focused).toBe('heading Rules');
  await page.goBack();
  await expect.poll(focused).toBe('heading What next');
  await page.goBack();
  await expect.poll(focused).toBe('heading Anime Planner');

  // The search field of Add anime takes the focus itself and keeps it.
  await page.getByRole('link', { name: 'Add anime' }).click();
  const field = page.getByRole('searchbox', { name: 'Search AniList for an anime' });
  await expect(field).toBeFocused();
  await page.goBack();

  await page.getByRole('button', { name: 'Watched one more episode of First Part' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  await expect.poll(focused).toBe('heading Your score?');
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  await expect.poll(focused).toBe('heading Sort & filter');
});

test('the title of a page does not take the focus from a field that is already in use', async ({ page }) => {
  await page.goto('/search');
  const field = page.getByRole('searchbox', { name: 'Search AniList for an anime' });
  await expect(field).toBeFocused();
  // The page can say that it enters after the first letters are typed (Chrome 159).
  await page.locator('app-search').dispatchEvent('ionViewWillEnter');
  await expect(field).toBeFocused();
});

test('the page behind a window is hidden from screen readers once the title is reached, and shows again after it', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/next');
  const behind = page.locator('ion-router-outlet');
  const defer = page.locator('app-next ion-button', { hasText: 'Defer' }).first();
  await defer.click();
  await expect(page.getByRole('heading', { name: 'Defer', exact: true })).toBeFocused();
  await expect(behind).toHaveAttribute('aria-hidden', 'true');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(behind).not.toHaveAttribute('aria-hidden');

  // Closed before that moment, the page must not be hidden afterwards.
  await defer.click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Defer', exact: true })).toBeHidden();
  await page.waitForTimeout(1200);
  await expect(behind).not.toHaveAttribute('aria-hidden');
});

for (const [mode, min] of [
  ['md', 48],
  ['ios', 44],
] as const) {
  test(`every control is at least ${min} px high and wide (${mode})`, async ({ page }) => {
    // A window that is still growing measures smaller than it is.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/?ionic:mode=${mode}`);
    await page.locator('.card-main').first().click();
    await expect(page.getByRole('button', { name: 'Score 10' })).toBeVisible();
    expect(await smallControls(page, min)).toEqual([]);
    await page.getByRole('button', { name: 'Sort & filter' }).click();
    await page.getByRole('button', { name: 'TV', exact: true }).click();
    expect(await smallControls(page, min)).toEqual([]);
    await page.getByRole('button', { name: 'Show 1 anime' }).click();
    await expect(page.locator('app-sort-sheet')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Clear filters' })).toBeVisible();
    expect(await smallControls(page, min)).toEqual([]);
    await page.getByRole('searchbox').fill('first');
    await expect(page.getByRole('button', { name: 'reset' })).toBeVisible();
    expect(await smallControls(page, min)).toEqual([]);
    const covered = () =>
      page.locator('ion-searchbar.find').evaluate((bar) => {
        const [field, clear] = [bar.querySelector('input')!, bar.querySelector('button.searchbar-clear-button')!];
        const textEnd = field.getBoundingClientRect().right - parseFloat(getComputedStyle(field).paddingInlineEnd);
        return Math.round(textEnd - clear.getBoundingClientRect().left);
      });
    await expect.poll(covered, 'px of the typed text under the clear button').toBeLessThanOrEqual(0);

    await page.goto(`/anime/1?ionic:mode=${mode}`);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Score 10' })).toBeVisible();
    expect(await smallControls(page, min)).toEqual([]);

    await page.goto(`/next?ionic:mode=${mode}`);
    const main = page.getByRole('article', { name: 'Main pick' });
    await expect(main).toBeVisible();
    expect(await smallControls(page, min)).toEqual([]);
    await main.getByRole('button', { name: /^Defer/ }).click();
    await expect(page.getByRole('list', { name: 'Your watch order' })).toBeVisible();
    expect(await smallControls(page, min)).toEqual([]);

    await page.goto(`/settings?ionic:mode=${mode}`);
    await page.getByRole('button', { name: 'Delete data on this phone' }).click();
    await expect(page.locator('ion-alert')).toBeVisible();
    expect(await smallControls(page, min)).toEqual([]);
  });
}

for (const [colorScheme, background] of [
  ['light', [255, 255, 255]],
  ['dark', [18, 18, 18]],
] as const) {
  test(`What next reads well in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/next');
    await expect(page.getByText('not in your list').first()).toBeVisible();
    expect(await paleTexts(page, 'app-next ion-content', background)).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the page of an anime reads well in ${colorScheme} (B1.2)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/anime/1');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    const background = colorScheme === 'light' ? [255, 255, 255] : [18, 18, 18];
    expect(await paleTexts(page, 'app-details ion-content', background)).toEqual([]);
  });

  test(`the list and its two sheets read well in ${colorScheme} (B1.3, B1.5)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/');
    const button = page.getByRole('button', { name: 'Sort & filter' });
    await button.click();
    await page.getByRole('button', { name: 'Last change' }).click();
    await page.getByRole('button', { name: 'TV', exact: true }).click();
    const background = colorScheme === 'light' ? [255, 255, 255] : [18, 18, 18];
    expect(await paleTexts(page, 'app-sort-sheet', background)).toEqual([]);
    await page.getByRole('button', { name: 'Show 1 anime' }).click();
    await expect(page.locator('app-sort-sheet')).toBeHidden();
    await expect(page.getByText('1 of 1 · TV')).toBeVisible();
    expect(await paleTexts(page, 'app-home .editor', background)).toEqual([]);

    // The statuses, after a swipe to the left.
    const row = (await page.locator('.card-row').first().boundingBox())!;
    await page.mouse.move(row.x + row.width - 20, row.y + 20);
    await page.mouse.down();
    await page.mouse.move(row.x + 60, row.y + 20, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator('app-status-sheet').getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(await paleTexts(page, 'app-status-sheet', background)).toEqual([]);
    expect(await smallControls(page, 48)).toEqual([]);
  });
}

for (const [colorScheme, background] of [
  ['light', [255, 255, 255]],
  ['dark', [0, 0, 0]],
] as const) {
  test(`the notes of the Rules page and the "Not for me" menu read well on iOS in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/settings?ionic:mode=ios');
    await expect(page.getByText('Treated like Planning')).toBeVisible();
    expect(await paleTexts(page, 'app-settings ion-list', background)).toEqual([]);

    await page.goto('/next?ionic:mode=ios');
    await page.getByRole('button', { name: 'Not for me: First Part' }).click();
    await expect(page.getByRole('button', { name: 'Not interested' })).toBeVisible();
    expect(await paleTexts(page, 'ion-action-sheet', background)).toEqual([]);
  });
}
