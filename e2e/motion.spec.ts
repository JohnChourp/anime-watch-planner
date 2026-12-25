import { expect, test, type Page } from '@playwright/test';

/** What moves (B7.4): the cover between its card and its page, the cards when the list changes, a new count, a ✓. */
const NONE = { year: null, month: null, day: null };
const entry = (n: number, values: object = {}) => ({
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
    title: { romaji: `Title ${String(n).padStart(2, '0')}`, english: null },
    coverImage: { large: `https://covers.test/${n}.svg` },
    nextAiringEpisode: null,
    startDate: { year: 2020, month: 1, day: 1 },
    relations: { edges: [] },
    genres: [],
    tags: [],
    averageScore: null,
    duration: 24,
  },
  ...values,
});
const many = (count: number, values: object = {}) => Array.from({ length: count }, (_, i) => entry(i + 1, values));

interface Move {
  what: string;
  from: string;
  delay: number;
}

/** AniList with `entries`; `writes` is what the app sends. The page keeps every movement that starts in code. */
async function open(page: Page, entries: ReturnType<typeof entry>[], url = '/', { completesByItself = false } = {}) {
  const writes: { id: number; progress?: number; status?: string }[] = [];
  await page.addInitScript(() => {
    localStorage.setItem(
      'capacitor-storage_anilist.token',
      JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 24 * 3600_000 }),
    );
    const moves: object[] = [];
    const checks: string[] = [];
    Object.assign(window, { moves, checks });
    // Heard as it starts: a ✓ is gone before a test that looks now and then would see it.
    document.addEventListener('animationstart', ({ animationName, target }) => {
      if (animationName === 'app-check') checks.push((target as Element).classList[0]);
    });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const { transform, opacity } = frames as { transform?: string[]; opacity?: number[] };
      const { delay = 0 } = options as KeyframeAnimationOptions;
      const what = this.querySelector('.title')?.textContent ?? this.className;
      moves.push({ what, from: transform?.[0] ?? `opacity ${opacity?.[0]}`, delay });
      return animate.call(this, frames, options);
    };
  });
  await page.route('https://covers.test/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="230" height="326"><rect width="230" height="326" fill="teal"/></svg>',
    }),
  );
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('Media(id')) {
      const Media = { id: variables.id, description: 'A ship.', endDate: NONE, studios: { nodes: [] } };
      return route.fulfill({ json: { data: { Media } } });
    }
    if (query.includes('SaveMediaListEntry')) {
      const { id, scoreRaw, ...fields } = variables;
      writes.push(variables);
      const saved = entries.find((item) => item.id === id)!;
      Object.assign(
        saved,
        fields,
        { updatedAt: 1_800_000_000 },
        scoreRaw === undefined ? {} : { score: scoreRaw / 10 },
      );
      // As AniList does at the last episode, whatever status was sent.
      if (completesByItself && fields.progress === saved.media.episodes) saved.status = 'COMPLETED';
      return route.fulfill({ json: { data: { SaveMediaListEntry: saved } } });
    }
    return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
  });
  await page.goto(url);
  await expect(page.locator('.card-main').first()).toBeVisible();
  await still(page);
  return writes;
}

/** How far from its new place a slide starts, in px. */
const distance = ({ from }: Move) => parseFloat(from.replace('translateY(', ''));

/** Nothing moves any more, and the notes start from here. */
async function still(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every(({ playState }) => playState === 'finished'));
  await page.evaluate(() => ((window as unknown as { moves: Move[] }).moves.length = 0));
}

const moves = (page: Page) => page.evaluate(() => (window as unknown as { moves: Move[] }).moves);
const checks = (page: Page) => page.evaluate(() => (window as unknown as { checks: string[] }).checks);
const card = (page: Page, n: number) => page.locator(`app-home app-anime-card[data-anime="${n}"]`);
const cover = (page: Page, n: number) => card(page, n).locator('.to-page');
const details = (page: Page) => page.locator('app-details');
const back = (page: Page) => details(page).getByRole('button', { name: 'List', exact: true });
const plus = (page: Page, n: number) => card(page, n).locator('.step');
/** The one cover that flies, and the places in the page it can leave behind. */
const flying = (page: Page) => page.locator('ion-router-outlet > .cover');
const top = async (page: Page, n: number) => (await cover(page, n).locator('.cover').boundingBox())!;

/** The page of an anime has opened: Ionic lets it be touched, and the cover has landed. */
async function opened(page: Page) {
  await page.waitForFunction(() => {
    const details = document.querySelector<HTMLElement>('app-details:not(.ion-page-invisible)');
    return details?.style.pointerEvents === '' && !document.querySelector('ion-router-outlet > .cover');
  });
}

/** Does `act`, holds the flight and says where it starts and ends, and whether the two covers in place are hidden. */
async function flight(page: Page, act: () => Promise<unknown>) {
  const seen = page.evaluate(
    () =>
      new Promise<{ from: number[]; to: number[]; hidden: string[] }>((resolve) => {
        const look = () => {
          const copy = document.querySelector('ion-router-outlet > .cover');
          const [animation] = copy?.getAnimations() ?? [];
          if (!copy || !animation) return requestAnimationFrame(look);
          const at = (time: number) => {
            animation.currentTime = time;
            const { x, y, width } = copy.getBoundingClientRect();
            return [x, y, width];
          };
          const to = at(Number(animation.effect!.getComputedTiming().duration) - 0.01);
          const from = at(0);
          const anime = (copy as HTMLImageElement).src;
          const inPlace = [...document.querySelectorAll<HTMLImageElement>('.ion-page .cover')].filter(
            (img) => img !== copy && img.src === anime,
          );
          resolve({
            from,
            to,
            hidden: inPlace.map((c) => getComputedStyle(c).opacity),
          });
        };
        look();
      }),
  );
  await act();
  return seen;
}

function same(place: number[], box: { x: number; y: number; width: number }) {
  [box.x, box.y, box.width].forEach((value, i) => expect(Math.abs(place[i] - value)).toBeLessThan(1));
}

for (const mode of ['md', 'ios']) {
  test(`the cover flies from its card to the page and back to it (${mode})`, async ({ page }) => {
    await open(page, many(4), `/?ionic:mode=${mode}`);
    const small = await top(page, 3);
    const there = await flight(page, () => cover(page, 3).click());
    expect(there.hidden).toEqual(['0', '0']);
    same(there.from, small);
    await expect(flying(page)).toHaveCount(0);
    const large = (await details(page).locator('.cover').boundingBox())!;
    expect(large.width).toBe(120);
    same(there.to, large);

    await still(page);
    const home = await flight(page, () => back(page).click());
    same(home.from, large);
    same(home.to, small);
    await expect(details(page)).toHaveCount(0);
    await expect(flying(page)).toHaveCount(0);
    await expect(cover(page, 3).locator('.cover')).toHaveCSS('opacity', '1');
  });
}

test('the cover lands on its card also when a +1 on the page gave the card a new place', async ({ page }) => {
  await open(page, many(6));
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  await page.locator('app-sort-sheet').getByText('Last change').click();
  await page.locator('app-sort-sheet').getByText('Done').click();
  await expect(page.locator('ion-modal')).toHaveCount(0);
  const old = await top(page, 4);
  await cover(page, 4).click();
  await opened(page);
  await details(page).getByRole('button', { name: 'Watched one more episode of Title 04' }).click();
  await expect(page.locator('ion-toast.undo')).toBeVisible();
  const home = await flight(page, () => back(page).click());
  await expect(details(page)).toHaveCount(0);
  const now = await top(page, 4);
  expect(now.y).toBeLessThan(old.y); // First now, as the last change.
  same(home.to, now);
});

test('on iOS the list is sorted again also after the swipe from the edge', async ({ page }) => {
  await open(page, many(6), '/?ionic:mode=ios');
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  await page.locator('app-sort-sheet').getByText('Last change').click();
  await page.locator('app-sort-sheet').getByText('Done').click();
  await expect(page.locator('ion-modal')).toHaveCount(0);
  await cover(page, 4).click();
  await opened(page);
  await details(page).getByRole('button', { name: 'Watched one more episode of Title 04' }).click();
  await expect(page.locator('ion-toast.undo')).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 400 }] });
  await touch('touchStart', 5);
  for (let x = 30; x <= 360; x += 30) {
    await touch('touchMove', x);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd');
  await expect(details(page)).toHaveCount(0);
  await expect(page.locator('app-home .title').first()).toHaveText('Title 04');
});

test('a cover that the toolbar hides does not fly over it', async ({ page }) => {
  await open(page, many(4));
  await cover(page, 2).click();
  await opened(page);
  await details(page)
    .locator('ion-content')
    .evaluate((el) =>
      (el as unknown as { scrollToPoint(x: number, y: number, ms: number): void }).scrollToPoint(0, 150, 0),
    );
  await expect.poll(async () => (await details(page).locator('.cover').boundingBox())!.y).toBeLessThan(0);
  await still(page);
  await back(page).click();
  await expect(details(page)).toHaveCount(0);
  expect((await moves(page)).filter(({ what }) => what.includes('cover'))).toEqual([]);
});

test('a card that is not in the tab any more gets no flight, and the page closes', async ({ page }) => {
  await open(page, many(4));
  await cover(page, 2).click();
  await opened(page);
  await details(page).getByRole('button', { name: 'Paused' }).click();
  await expect(page.locator('ion-toast.undo')).toBeVisible();
  await still(page);
  await back(page).click();
  await expect(details(page)).toHaveCount(0);
  await expect(card(page, 2)).toHaveCount(0);
  expect((await moves(page)).filter(({ what }) => what.includes('cover'))).toEqual([]);
});

test('the list is just there when the user comes back: nothing on it comes in again', async ({ page }) => {
  await open(page, many(30));
  await cover(page, 2).click();
  await expect(details(page).locator('.summary .text')).toBeVisible();
  await still(page);
  await page.evaluate(() => {
    const started: string[] = [];
    Object.assign(window, { started });
    document.addEventListener('animationstart', (event) => started.push(event.animationName));
  });
  await back(page).click();
  await expect(details(page)).toHaveCount(0);
  await still(page);
  expect(await page.evaluate(() => (window as unknown as { started: string[] }).started)).toEqual([]);
});

test('on iOS the cover follows the swipe from the edge, also when it is let go early', async ({ page }) => {
  await open(page, many(4), '/?ionic:mode=ios');
  await cover(page, 3).click();
  await opened(page);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 500 }] });
  const drag = async (from: number, to: number) => {
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', from + ((to - from) * i) / 10);
      await page.waitForTimeout(16);
    }
  };
  const large = (await details(page).locator('.cover').boundingBox())!;
  await touch('touchStart', 5);
  await drag(5, 200);
  await expect.poll(async () => (await flying(page).boundingBox())?.width).toBeLessThan(large.width - 10);
  expect((await flying(page).boundingBox())!.width).toBeGreaterThan(48);
  await drag(200, 30);
  await page.waitForTimeout(200);
  await touch('touchEnd');
  await expect(flying(page)).toHaveCount(0);
  await expect(details(page).locator('.cover')).toHaveCSS('opacity', '1');

  await touch('touchStart', 5);
  await drag(5, 350);
  await touch('touchEnd');
  await expect(details(page)).toHaveCount(0);
  await expect(flying(page)).toHaveCount(0);
  await expect(cover(page, 3).locator('.cover')).toHaveCSS('opacity', '1');
});

test('cards slide from where they were, and a tap on the way counts for the card that is seen', async ({ page }) => {
  const writes = await open(page, many(8));
  const before = (await card(page, 2).boundingBox())!.y;
  // Held half way: the one after the open card is between its old and its new place.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      animation.pause();
      animation.currentTime = 40;
      return animation;
    };
  });
  await card(page, 1).locator('.card-main').click();
  await expect.poll(async () => (await moves(page)).map(({ what }) => what)).toContain('Title 02');
  const slide = (await moves(page)).find(({ what }) => what === 'Title 02')!;
  const halfWay = (await card(page, 2).boundingBox())!.y;
  const after = await card(page, 2).evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.y - new DOMMatrix(getComputedStyle(el).transform).m42;
  });
  expect(before).toBeLessThan(halfWay);
  expect(halfWay).toBeLessThan(after);
  expect(distance(slide)).toBeCloseTo(before - after, 0);

  const step = (await plus(page, 2).boundingBox())!;
  await page.mouse.click(step.x + step.width / 2, step.y + step.height / 2);
  await expect.poll(() => writes).toEqual([{ id: 200, progress: 6 }]);
});

test('"Sort again" slides the cards; what is not on the screen does not move', async ({ page }) => {
  await open(page, many(40));
  await page.getByRole('button', { name: 'Sort & filter' }).click();
  await page.locator('app-sort-sheet').getByText('Last change').click();
  await page.locator('app-sort-sheet').getByText('Done').click();
  await expect(page.locator('ion-modal')).toHaveCount(0);
  await plus(page, 3).click();
  await expect(page.getByRole('button', { name: 'Sort again' })).toBeVisible();
  await still(page);
  const old = (await card(page, 3).boundingBox())!.y;
  await page.getByRole('button', { name: 'Sort again' }).click();
  await expect.poll(async () => (await moves(page)).length).toBeGreaterThan(0);
  const slides = await moves(page);
  await still(page);
  const now = (await card(page, 3).boundingBox())!.y;
  expect(now).toBeLessThan(old); // First now.
  expect(slides.map(({ what }) => what).sort()).toEqual(['Title 01', 'Title 02', 'Title 03']);
  expect(distance(slides.find(({ what }) => what === 'Title 03')!)).toBeCloseTo(old - now, 0);
});

test('an anime that is Completed gets a ✓ where it stands, then the others close the gap', async ({ page }) => {
  const entries = many(5);
  entries[1].progress = 11;
  await open(page, entries);
  const [second, third] = [await card(page, 2).boundingBox(), await card(page, 3).boundingBox()];
  // The picture of the card that leaves is held, to look at it.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      if (this.matches('.editor > app-anime-card')) {
        animation.pause();
        Object.assign(window, { letGo: () => animation.play() });
      }
      return animation;
    };
  });
  await plus(page, 2).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  const check = page.locator('.editor > app-anime-card .app-check');
  await expect(check).toHaveCount(1);
  // The one that left is a picture: no tap, no name for a screen reader, not a card of the list.
  const copy = page.locator('.editor > app-anime-card');
  expect(Math.abs((await copy.boundingBox())!.y - second!.y)).toBeLessThan(1);
  expect(await copy.evaluate((el: HTMLElement) => el.inert)).toBe(true);
  // It is saved, so the note that was on the card is not seen any more.
  expect(await copy.locator('.card-note').evaluate((note) => getComputedStyle(note).visibility)).toBe('hidden');
  await expect(card(page, 2)).toHaveCount(0);
  const slide = (await moves(page)).filter(({ what }) => what === 'Title 03').at(-1)!;
  expect(slide.delay).toBeGreaterThan(300);
  await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
  await expect(copy).toHaveCount(0);
  await still(page);
  expect(Math.abs((await card(page, 3).boundingBox())!.y - second!.y)).toBeLessThan(1);
  expect(third!.y).toBeGreaterThan(second!.y);
});

test('"Not now" on the last episode shows no ✓, though AniList answers Completed for a moment (4.5)', async ({
  page,
}) => {
  const entries = many(3);
  entries[1].progress = 11;
  await open(page, entries, '/', { completesByItself: true });
  await plus(page, 2).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Not now' }).click();
  await expect(page.locator('ion-toast.undo')).toBeVisible();
  await expect(card(page, 2)).toContainText('12 / 12');
  expect(await checks(page)).toEqual([]);
});

test('Completed on the page of an anime shows the ✓ on its cover, once', async ({ page }) => {
  await open(page, many(3));
  await cover(page, 1).click();
  await opened(page);
  const status = (name: string) => details(page).getByRole('button', { name });
  await status('Completed').click();
  await expect.poll(() => checks(page)).toEqual(['frame']);
  // Over, it leaves nothing behind that could start it again.
  await expect(details(page).locator('.frame')).not.toHaveClass(/app-check/);
  // From one status to another that is not Completed there is none.
  await status('Paused').click();
  await expect(status('Paused')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('ion-toast.undo')).toContainText('Moved to Paused');
  expect(await checks(page)).toEqual(['frame']);
});

test('a card that stays, as in the search, shows the ✓ on its own cover', async ({ page }) => {
  await open(page, many(3));
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('title 02');
  await expect(page.locator('.found')).toHaveText('1 found');
  await card(page, 2).locator('.card-main').click();
  await card(page, 2).getByRole('button', { name: 'Completed' }).click();
  await expect.poll(() => checks(page)).toEqual(['to-page']);
  await expect(cover(page, 2)).not.toHaveClass(/app-check/);
  expect(await checks(page)).toEqual(['to-page']);
});

test('no ✓ when a Completed title stays so, after a change that failed or was undone', async ({ page }) => {
  await open(page, [...many(2, { status: 'COMPLETED', progress: 12 }), entry(3)]);
  await page.locator('ion-segment-button', { hasText: 'Completed' }).click();
  await cover(page, 1).click();
  await opened(page);
  const status = (name: string) => details(page).getByRole('button', { name });
  await status('Paused').click();
  await page.locator('ion-toast.undo').getByRole('button', { name: 'Undo' }).click();
  await expect(status('Completed')).toHaveAttribute('aria-pressed', 'true');
  await page.route('https://graphql.anilist.co/**', (route) => route.fulfill({ status: 503, json: {} }));
  await status('Paused').click();
  await expect(details(page).getByRole('alert')).toBeVisible();
  await expect(status('Completed')).toHaveAttribute('aria-pressed', 'true');
  expect(await checks(page)).toEqual([]);
});

test('the ✓ of the page is not shown again on the card behind it', async ({ page }) => {
  await open(page, many(3));
  await page.getByRole('searchbox', { name: 'Search your list' }).fill('title 02');
  await cover(page, 2).click();
  await opened(page);
  await details(page).getByRole('button', { name: 'Completed' }).click();
  await expect.poll(() => checks(page)).toEqual(['frame']);
  await details(page).getByRole('button', { name: 'Score 9', exact: true }).click();
  await expect(page.locator('ion-toast.undo')).toContainText('Score');
  await back(page).click();
  await expect(details(page)).toHaveCount(0);
  await expect(card(page, 2)).toContainText('Completed');
  await still(page);
  expect(await checks(page)).toEqual(['frame']);
});

test('a new count comes in from below after +1 and from above after −1', async ({ page }) => {
  await open(page, many(3));
  await plus(page, 1).click();
  await expect(card(page, 1)).toContainText('6 / 12');
  expect((await moves(page)).filter(({ from }) => from.includes('%'))).toEqual([
    expect.objectContaining({ from: 'translateY(60%)' }),
  ]);
  await card(page, 1).locator('.card-main').click();
  await still(page);
  await card(page, 1).getByRole('button', { name: 'One episode less of Title 01' }).click();
  await expect(card(page, 1)).toContainText('5 / 12');
  expect((await moves(page)).filter(({ from }) => from.includes('%'))).toEqual([
    expect.objectContaining({ from: 'translateY(-60%)' }),
  ]);
});

test('a new tab: only the cards on the screen come in, and none slides over from the old one', async ({ page }) => {
  await open(page, [
    ...many(3),
    ...many(60).map((e, i) => ({ ...e, id: 9000 + i, status: 'PLANNING', media: { ...e.media, id: 900 + i } })),
  ]);
  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await expect(page.locator('app-home app-anime-card')).toHaveCount(60);
  const came = async () => (await moves(page)).filter(({ what }) => what.startsWith('Title'));
  await expect.poll(async () => (await came()).length).toBeGreaterThan(3);
  expect((await came()).length).toBeLessThan(15);
  await still(page);
  await page.locator('ion-segment-button', { hasText: /^Watching/ }).click();
  await expect(page.locator('app-home app-anime-card')).toHaveCount(3);
  await expect.poll(came).toHaveLength(3);
  expect((await came()).every(({ from }) => from === 'translateY(8px)')).toBe(true);
});

test('with "reduce motion" nothing moves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const entries = many(4);
  entries[0].progress = 11;
  await open(page, entries);
  await cover(page, 2).click();
  await expect(details(page)).toBeVisible();
  await back(page).click();
  await expect(details(page)).toHaveCount(0);
  await plus(page, 2).click();
  await expect(card(page, 2)).toContainText('6 / 12');
  await plus(page, 1).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  await expect(card(page, 1)).toHaveCount(0);
  const ours = (await moves(page)).filter(({ what }) => !what.includes('alert') && !what.includes('toast'));
  expect(ours).toEqual([]);
});

test('"reduce motion" turned on while the app is open keeps the cover where it is', async ({ page }) => {
  await open(page, many(4));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await cover(page, 2).click();
  await opened(page);
  await back(page).click();
  await expect(details(page)).toHaveCount(0);
  expect((await moves(page)).filter(({ what }) => what.includes('cover'))).toEqual([]);
});
