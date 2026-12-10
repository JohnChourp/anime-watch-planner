import { expect, test } from '@playwright/test';

/** The score from the app (B1.1): after "Completed", and on the open card. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'capacitor-storage_anilist.token',
      JSON.stringify({ accessToken: 'local-test-session', expiresAt: Date.now() + 3600_000 }),
    );
  });
});

test('asks for a score after Completed, then changes and removes it on the card', async ({ page }) => {
  const state = { status: 'CURRENT', progress: 11, score: 0 };
  const writes: Record<string, unknown>[] = [];
  const entry = () => ({
    id: 11,
    ...state,
    repeat: 0,
    updatedAt: 100,
    startedAt: null,
    completedAt: null,
    media: { id: 111, title: { romaji: 'Bravo', english: null }, coverImage: null, episodes: 12 },
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection')) {
      return route.fulfill({
        json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: [entry()] }] } } },
      });
    }
    const { id, scoreRaw, ...fields } = variables;
    expect(id).toBe(11);
    writes.push({ scoreRaw, ...fields });
    Object.assign(state, fields, scoreRaw === undefined ? {} : { score: scoreRaw / 10 });
    return route.fulfill({ json: { data: { SaveMediaListEntry: entry() } } });
  });
  await page.goto('/');
  await page.locator('.card-main').click();
  await page.getByRole('button', { name: 'Watched one more episode of Bravo' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  const sheet = page.locator('ion-modal.score-sheet');
  await expect(sheet.getByRole('heading', { name: 'Your score?' })).toBeVisible();
  await expect(sheet.getByText('Bravo')).toBeVisible();
  // Completed is saved before the question.
  expect(writes).toEqual([{ progress: 12, status: 'COMPLETED' }]);
  await sheet.getByRole('button', { name: 'Score 8', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => writes.slice(1)).toEqual([{ scoreRaw: 80 }]);
  const card = page.locator('app-score-picker');
  await expect(card.getByRole('button', { name: 'Score 8', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Score 9', exact: true }).click();
  await expect.poll(() => writes.slice(2)).toEqual([{ scoreRaw: 90 }]);
  await card.getByRole('button', { name: 'Remove score' }).click();
  await expect.poll(() => writes.slice(3)).toEqual([{ scoreRaw: 0 }]);
  await expect(card.locator('[aria-pressed="true"]')).toHaveCount(0);
});

test('Skip keeps Completed and sends no score', async ({ page }) => {
  let writes = 0;
  let status = 'CURRENT';
  const entry = () => ({
    id: 11,
    status,
    progress: status === 'CURRENT' ? 11 : 12,
    score: 0,
    repeat: 0,
    updatedAt: 100,
    media: { id: 111, title: { romaji: 'Bravo', english: null }, coverImage: null, episodes: 12 },
  });
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('SaveMediaListEntry')) {
      writes++;
      status = 'COMPLETED';
      return route.fulfill({ json: { data: { SaveMediaListEntry: entry() } } });
    }
    return route.fulfill({
      json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: [entry()] }] } } },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Watched one more episode of Bravo' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  await page.locator('ion-modal.score-sheet').getByRole('button', { name: 'Skip' }).click();
  await expect(page.locator('ion-modal.score-sheet')).toBeHidden();
  await expect(page.locator('ion-segment-button').filter({ hasText: 'Completed' })).toContainText('1');
  // Longer than the app waits before it sends a score.
  await page.waitForTimeout(600);
  expect(writes).toBe(1);
});

test('a Completed that fails keeps its message and asks for no score', async ({ page }) => {
  const entry = {
    id: 11,
    status: 'CURRENT',
    progress: 11,
    score: 0,
    repeat: 0,
    updatedAt: 100,
    media: { id: 111, title: { romaji: 'Bravo', english: null }, coverImage: null, episodes: 12 },
  };
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('SaveMediaListEntry')) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({
      json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: [entry] }] } } },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Watched one more episode of Bravo' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  await expect(page.locator('.card-note.problem')).toContainText('Could not save the episode count');
  await expect(page.locator('ion-modal.score-sheet')).toHaveCount(0);
});

test('a score that is not saved says so on its card, and after the question', async ({ page }) => {
  const entries = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    status: i ? 'COMPLETED' : 'CURRENT',
    progress: i ? 12 : 11,
    score: 0,
    repeat: 0,
    updatedAt: 100,
    media: { id: i + 101, title: { romaji: `Title ${i}`, english: null }, coverImage: null, episodes: 12 },
  }));
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection')) {
      return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
    }
    const { id, scoreRaw, ...fields } = variables;
    if (scoreRaw !== undefined) return route.fulfill({ status: 503, json: {} });
    const entry = entries.find((item) => item.id === id)!;
    Object.assign(entry, fields);
    return route.fulfill({ json: { data: { SaveMediaListEntry: entry } } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Watched one more episode of Title 0' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Completed' }).click();
  await page.locator('ion-modal.score-sheet').getByRole('button', { name: 'Score 8', exact: true }).click();
  const alert = page.locator('ion-alert').filter({ hasText: 'Could not save the score' });
  await expect(alert).toContainText('Title 0');
  await alert.getByRole('button', { name: 'OK' }).click();
  await expect(alert).toHaveCount(0);

  await page.locator('ion-segment-button').filter({ hasText: 'Completed' }).click();
  const card = page.locator('app-anime-card').filter({ hasText: 'Title 1' }).first();
  await card.locator('.card-main').click();
  await card.getByRole('button', { name: 'Score 9', exact: true }).click();
  const note = card.locator('.card-note.problem');
  await expect(note).toContainText('Could not save the score');
  await expect(note).toBeInViewport();
});
