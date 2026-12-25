import { Directory, Encoding, type FilesystemPlugin } from '@capacitor/filesystem';
import { expect, test, type Page } from '@playwright/test';

declare global {
  interface Window {
    Capacitor: { Plugins: { Filesystem: FilesystemPlugin } };
  }
}

function readOfflineList(page: Page) {
  return page.evaluate(
    async (options) => {
      const file = await window.Capacitor.Plugins.Filesystem.readFile(options).catch(() => null);
      return file ? JSON.parse(String(file.data)) : null;
    },
    { path: 'anilist-list.json', directory: Directory.LibraryNoCloud, encoding: Encoding.UTF8 },
  );
}

async function simulateFullDisk(page: Page, readOnly = false) {
  // Keep reads real; optionally deny the marker and deletion as well as the list write.
  await page.evaluate((readOnly) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (
        (value?.path?.endsWith('/anilist-list.json.tmp') ||
          (readOnly && value?.path?.endsWith('/anilist-list.stale'))) &&
        sessionStorage.getItem('disk-full')
      ) {
        throw new DOMException('Disk full', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key) {
      if (readOnly && String(key).endsWith('/anilist-list.json') && sessionStorage.getItem('disk-full')) {
        throw new DOMException('Read only', 'ReadOnlyError');
      }
      return remove.call(this, key);
    };
    sessionStorage.setItem('disk-full', '1');
  }, readOnly);
}

/** Opens the card of a title, on whichever status tab it is (task 4.2 replaced the title picker). */
async function openCard(page: Page, title: string) {
  // In the list: a card that left it stays beside it as a picture for a moment (B7.4).
  const card = page
    .locator('.cards .card-main')
    .filter({ has: page.locator('.title').getByText(title, { exact: true }) });
  await expect(page.locator('ion-segment')).toBeVisible();
  for (const tab of await page.locator('ion-segment-button').all()) {
    await tab.click();
    // Wait until the chosen tab's cards are on screen before looking for the title.
    const name = ((await tab.textContent()) ?? '').trim().split(/\s+/)[0];
    await expect(page.locator('.cards')).toHaveAttribute('aria-label', name);
    if (await card.count()) break;
  }
  if ((await card.getAttribute('aria-expanded')) !== 'true') await card.click();
}

async function closeCard(page: Page) {
  await page.locator('.card-main[aria-expanded="true"]').click();
}

test.beforeEach(async ({ page }) => {
  // Restore the session through the web storage adapter in this isolated browser context.
  await page.addInitScript(() => {
    if (!localStorage.getItem('capacitor-storage_anilist.token'))
      localStorage.setItem(
        'capacitor-storage_anilist.token',
        JSON.stringify({
          accessToken: 'local-test-session',
          expiresAt: Date.now() + 3600_000,
        }),
      );
  });
});

const entry = (id: number, title: string, state: string) => ({
  id,
  status: state,
  progress: 2,
  score: 0,
  repeat: 0,
  updatedAt: 100,
  startedAt: null,
  completedAt: null,
  media: { id: id + 100, title: { romaji: title, english: null }, coverImage: null },
});
test('changes only the selected existing anime and shows a change from AniList after refresh', async ({ page }) => {
  let status = 'PLANNING';
  let failNext = false;
  let writes = 0;
  let fullReads = 0;
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection')) {
      fullReads++;
      return route.fulfill({
        json: {
          data: {
            MediaListCollection: {
              hasNextChunk: false,
              lists: [{ entries: [entry(11, 'First title', 'COMPLETED'), entry(22, 'Second title', status)] }],
            },
          },
        },
      });
    }
    expect(query).toContain('SaveMediaListEntry');
    expect(variables.id).toBe(22);
    expect(Object.keys(variables).sort()).toEqual(['id', 'status']);
    writes++;
    if (failNext) return route.fulfill({ status: 503, json: { errors: [{ message: 'Unavailable' }] } });
    status = variables.status;
    return route.fulfill({ json: { data: { SaveMediaListEntry: entry(22, 'Second title', status) } } });
  });
  await page.goto('/');
  await openCard(page, 'Second title');
  const statusButton = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(statusButton('Planning')).toHaveAttribute('aria-pressed', 'true');
  await statusButton('Watching').click();
  await expect(page.getByText('Saved to AniList.')).toBeVisible();
  await expect(statusButton('Watching')).toHaveAttribute('aria-pressed', 'true');
  expect({ writes, fullReads }).toEqual({ writes: 1, fullReads: 1 });
  failNext = true;
  await statusButton('Dropped').click();
  await expect(page.getByText(/Could not confirm/)).toBeVisible();
  await expect(statusButton('Watching')).toHaveAttribute('aria-pressed', 'true');
  status = 'PAUSED';
  await page.locator('ion-refresher').dispatchEvent('ionRefresh');
  await expect(statusButton('Paused')).toHaveAttribute('aria-pressed', 'true');
  await openCard(page, 'First title');
  await expect(statusButton('Completed')).toHaveAttribute('aria-pressed', 'true');
  expect({ writes, fullReads }).toEqual({ writes: 2, fullReads: 2 });
});

test('distinguishes namesakes and keeps a delayed failure attached to its anime after switching titles', async ({
  page,
}) => {
  const rows = [
    [11, 1999, 'TV'],
    [22, 2020, 'MOVIE'],
    [33, 2020, 'MOVIE'],
    [44, null, null],
  ] as const;
  const entries = rows.map(([id, year, format]) => {
    const row = entry(id, 'Twin', 'CURRENT');
    return {
      ...row,
      media: {
        ...row.media,
        title: { english: id === 11 ? 'Twin' : null, romaji: id === 11 ? 'Other name' : 'Twin' },
        seasonYear: year,
        format,
      },
    };
  });
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => (release = resolve));
  const writes: number[] = [];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection')) {
      return route.fulfill({
        json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } },
      });
    }
    expect(query).toContain('SaveMediaListEntry');
    writes.push(variables.id);
    await delayed;
    return route.fulfill({ status: 503, json: {} });
  });
  await page.goto('/');
  const labels = ['', 'Twin (1999, TV)', 'Twin (2020, Movie) #122', 'Twin (2020, Movie) #133', 'Twin #144'];
  await expect(page.locator('.card-main .title')).toHaveText(labels.slice(1));
  await openCard(page, labels[2]);
  await page.getByRole('button', { name: 'Paused', exact: true }).click();
  await expect.poll(() => writes).toEqual([22]);
  await openCard(page, labels[1]);
  release();
  const failure = page.getByRole('alert').filter({ hasText: 'Could not confirm' });
  const failureOf = (label: string) =>
    page
      .locator('app-anime-card')
      .filter({ has: page.locator('.title').getByText(label, { exact: true }) })
      .getByRole('alert')
      .filter({ hasText: 'Could not confirm' });
  await expect(failureOf(labels[2])).toBeVisible();
  await expect(failure).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Watching', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await openCard(page, labels[2]);
  await expect(page.getByText(/Could not confirm/)).toHaveCount(1);
  await closeCard(page);
  await expect(failureOf(labels[2])).toBeVisible();
  await openCard(page, labels[1]);
  await page.getByRole('button', { name: 'Dropped', exact: true }).click();
  await expect(failure).toHaveCount(2);
  await expect(failureOf(labels[1])).toBeVisible();
  await expect(failureOf(labels[2])).toBeVisible();
});

test('explains how to enable editing after an offline start and enables it on pull-to-refresh', async ({ page }) => {
  let online = true;
  let viewerReads = 0;
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) {
      viewerReads++;
      if (!online) return route.abort('internetdisconnected');
      return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    }
    expect(query).toContain('MediaListCollection');
    return route.fulfill({
      json: {
        data: {
          MediaListCollection: { hasNextChunk: false, lists: [{ entries: [entry(11, 'First title', 'CURRENT')] }] },
        },
      },
    });
  });
  await page.goto('/');
  await openCard(page, 'First title');
  await expect(page.getByRole('button', { name: 'Paused' })).toBeEnabled();
  // Rendering precedes the final file rename. Read the same offline file the next launch will open.
  await expect.poll(() => readOfflineList(page)).toMatchObject({ userId: 5, entries: [{ id: 11, status: 'CURRENT' }] });
  online = false;
  await page.reload();
  await openCard(page, 'First title');
  const hint = page.getByText(/Reconnect.*pull down to refresh/i);
  await expect(hint).toBeVisible();
  // The six statuses and the ten scores.
  await expect(page.locator('fieldset button:disabled')).toHaveCount(16);
  await expect(page.getByRole('button', { name: 'Watching', exact: true })).toHaveAttribute('aria-pressed', 'true');
  online = true;
  const readsBeforeRefresh = viewerReads;
  await page.locator('ion-refresher').dispatchEvent('ionRefresh');
  await expect(page.getByRole('button', { name: 'Paused' })).toBeEnabled();
  expect(viewerReads).toBe(readsBeforeRefresh + 1);
  await expect(hint).toHaveCount(0);
});

test('shows the offline warning when a refresh confirms the selected status before dispatch', async ({ page }) => {
  let reads = 0;
  let writes = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (!query.includes('MediaListCollection')) {
      writes++;
      return route.fulfill({ status: 503, json: {} });
    }
    reads++;
    if (reads === 2) await held;
    const row = entry(11, 'First title', reads === 1 ? 'CURRENT' : 'PAUSED');
    return route.fulfill({
      json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: [row] }] } } },
    });
  });
  await page.goto('/');
  await openCard(page, 'First title');
  await expect.poll(() => readOfflineList(page)).toMatchObject({ entries: [{ status: 'CURRENT' }] });
  await simulateFullDisk(page);
  await page.locator('ion-refresher').dispatchEvent('ionRefresh');
  await expect.poll(() => reads).toBe(2);
  const paused = page.getByRole('button', { name: 'Paused', exact: true });
  await paused.click();
  release();
  const warning = page.getByRole('alert').filter({ hasText: 'offline copy on this device' });
  await expect(warning).toContainText('First title');
  await expect(paused).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Saved to AniList.', { exact: true })).toBeVisible();
  expect(await readOfflineList(page)).toMatchObject({ entries: [{ status: 'CURRENT' }] });
  await page.evaluate(() => sessionStorage.removeItem('disk-full'));
  await page.locator('ion-refresher').dispatchEvent('ionRefresh');
  await expect.poll(() => readOfflineList(page)).toMatchObject({ entries: [{ status: 'PAUSED' }] });
  await expect(warning).toHaveCount(0);
  expect(writes).toBe(0);
});

test('starts offline with a damaged cache and restores the list when AniList is reachable', async ({ page }) => {
  let online = true;
  let reads = 0;
  await page.route('https://graphql.anilist.co/**', (route) => {
    const { query } = route.request().postDataJSON();
    if (!online) return route.abort('internetdisconnected');
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    reads++;
    return route.fulfill({
      json: {
        data: {
          MediaListCollection: {
            hasNextChunk: false,
            lists: [{ entries: [entry(11, 'First title', 'CURRENT')] }],
          },
        },
      },
    });
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const picker = page.locator('.cards');
  await page.goto('/');
  await openCard(page, 'First title');
  await expect.poll(() => readOfflineList(page)).toMatchObject({ userId: 5 });
  await page.evaluate(
    async (options) => {
      const fs = window.Capacitor.Plugins.Filesystem;
      const file = JSON.parse(String((await fs.readFile(options)).data));
      delete file.entries[0].media.title;
      await fs.writeFile({ ...options, data: JSON.stringify(file) });
    },
    { path: 'anilist-list.json', directory: Directory.LibraryNoCloud, encoding: Encoding.UTF8 },
  );
  online = false;
  await page.reload();
  await expect(page.getByText('Pull down to load your list.')).toBeVisible();
  await expect(picker).toHaveCount(0);
  online = true;
  await page.locator('ion-refresher').dispatchEvent('ionRefresh');
  await openCard(page, 'First title');
  await expect(page.getByRole('button', { name: 'Watching', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
  expect(reads).toBe(2);
});

test('restores the confirmed status on restart even while the old offline file is fresh', async ({ page }) => {
  let status = 'CURRENT';
  let online = true;
  let fullReads = 0;
  await page.route('https://graphql.anilist.co/**', (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (!online) return route.abort('internetdisconnected');
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('SaveMediaListEntry')) {
      status = variables.status;
      return route.fulfill({ json: { data: { SaveMediaListEntry: entry(11, 'First title', status) } } });
    }
    fullReads++;
    return route.fulfill({
      json: {
        data: {
          MediaListCollection: {
            hasNextChunk: false,
            lists: [{ entries: [entry(11, 'First title', status)] }],
          },
        },
      },
    });
  });
  const picker = page.locator('.cards');
  await page.goto('/');
  await openCard(page, 'First title');
  await expect.poll(() => readOfflineList(page)).toMatchObject({ entries: [{ status: 'CURRENT' }] });
  await simulateFullDisk(page);
  await page.getByRole('button', { name: 'Paused', exact: true }).click();
  await expect(page.getByText('Saved to AniList.', { exact: true })).toBeVisible();
  await expect(page.getByText(/offline copy on this device/)).toBeVisible();
  expect(status).toBe('PAUSED');
  online = false;
  await page.reload();
  await expect(page.getByText(/refresh to restore your offline list/i)).toBeVisible();
  await expect(picker).toHaveCount(0);
  online = true;
  await page.reload();
  await openCard(page, 'First title');
  await expect(page.getByRole('button', { name: 'Paused', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => readOfflineList(page)).toMatchObject({ entries: [{ status: 'PAUSED' }] });
  expect(fullReads).toBe(2);
});

for (const interruption of [
  'lost reply',
  'storage unavailable before sending',
  'storage unavailable after sending',
] as const) {
  test(`restores the correct status after restart with ${interruption}`, async ({ page }) => {
    let status = 'CURRENT';
    let reads = 0;
    const writes: string[] = [];
    await page.route('https://graphql.anilist.co/**', async (route) => {
      const { query, variables } = route.request().postDataJSON();
      if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
      if (query.includes('MediaListCollection')) {
        reads++;
        return route.fulfill({
          json: {
            data: {
              MediaListCollection: {
                hasNextChunk: false,
                lists: [{ entries: [entry(11, 'First title', status)] }],
              },
            },
          },
        });
      }
      expect(query).toContain('SaveMediaListEntry');
      const protectedOnDisk = await page.evaluate(async (directory) => {
        const { files } = await window.Capacitor.Plugins.Filesystem.readdir({ directory, path: '' });
        return files.some((file) => file.name === 'anilist-list.stale');
      }, Directory.LibraryNoCloud);
      expect(protectedOnDisk).toBe(true);
      writes.push(variables.status);
      status = variables.status;
      if (interruption === 'lost reply') return route.abort('failed');
      if (interruption === 'storage unavailable after sending') await simulateFullDisk(page, true);
      return route.fulfill({ json: { data: { SaveMediaListEntry: entry(11, 'First title', status) } } });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto('/');
    await openCard(page, 'First title');
    await expect.poll(() => readOfflineList(page)).toMatchObject({ entries: [{ status: 'CURRENT' }] });
    const blocked = interruption === 'storage unavailable before sending';
    if (blocked) await simulateFullDisk(page, true);
    await button('Paused').click();
    const notice = blocked
      ? /No change was sent/
      : interruption === 'lost reply'
        ? /Could not confirm/
        : /offline copy on this device/;
    await expect(page.getByRole('alert').filter({ hasText: notice })).toBeVisible();
    expect(writes).toEqual(blocked ? [] : ['PAUSED']);
    expect(await readOfflineList(page)).toMatchObject({ entries: [{ status: 'CURRENT' }] });
    await page.reload();
    await openCard(page, 'First title');
    await expect(button(blocked ? 'Watching' : 'Paused')).toHaveAttribute('aria-pressed', 'true');
    expect(reads).toBe(blocked ? 1 : 2);
    if (blocked) {
      // The device can save again after the restart. Only an explicit tap sends the change.
      await button('Paused').click();
      await expect(page.getByText('Saved to AniList.', { exact: true })).toBeVisible();
    }
    await expect.poll(() => readOfflineList(page)).toMatchObject({ entries: [{ status: 'PAUSED' }] });
    expect(writes).toEqual(['PAUSED']);
  });
}

test('can restore the displayed status after AniList saves an edit but its reply is lost', async ({ page }) => {
  const writes: string[] = [];
  await page.route('https://graphql.anilist.co/**', (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection'))
      return route.fulfill({
        json: {
          data: {
            MediaListCollection: {
              hasNextChunk: false,
              lists: [{ entries: [entry(11, 'First title', 'CURRENT')] }],
            },
          },
        },
      });
    writes.push(variables.status);
    if (writes.length === 1) return route.abort('failed');
    return route.fulfill({ json: { data: { SaveMediaListEntry: entry(11, 'First title', variables.status) } } });
  });
  await page.goto('/');
  await openCard(page, 'First title');
  const watching = page.getByRole('button', { name: 'Watching', exact: true });
  await expect(watching).toBeDisabled();
  await page.getByRole('button', { name: 'Paused', exact: true }).click();
  await expect(page.getByText(/Could not confirm/)).toBeVisible();
  await watching.click();
  await expect(page.getByText('Saved to AniList.', { exact: true })).toBeVisible();
  await expect(watching).toBeDisabled();
  expect(writes).toEqual(['PAUSED', 'CURRENT']);
});

test('keeps a title-specific storage warning until the offline list is actually repaired', async ({ page }) => {
  const rows = [entry(11, 'First title', 'CURRENT'), entry(22, 'Second title', 'CURRENT')];
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const writes: number[] = [];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection'))
      return route.fulfill({
        json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: rows }] } } },
      });
    expect(query).toContain('SaveMediaListEntry');
    writes.push(variables.id);
    await held;
    if (variables.status === 'DROPPED') return route.fulfill({ status: 503, json: {} });
    const row = rows.find((item) => item.id === variables.id)!;
    row.status = variables.status;
    return route.fulfill({ json: { data: { SaveMediaListEntry: row } } });
  });
  await page.goto('/');
  await openCard(page, 'First title');
  await expect
    .poll(() => readOfflineList(page))
    .toMatchObject({
      entries: [
        { id: 11, status: 'CURRENT' },
        { id: 22, status: 'CURRENT' },
      ],
    });
  await simulateFullDisk(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Paused').click();
  await expect.poll(() => writes).toEqual([11]);
  await button('Dropped').click();
  await button('Paused').click();
  await openCard(page, 'Second title');
  release();
  const warning = page.getByRole('alert').filter({ hasText: 'offline copy on this device' });
  await expect(warning).toContainText('First title');
  await openCard(page, 'First title');
  await expect(page.getByText('Saved to AniList.', { exact: true })).toBeVisible();
  await button('Dropped').click();
  // On its card, which is open; without its card, as below, the page says it with the title.
  const remoteError = page.getByRole('alert').filter({ hasText: 'Could not confirm' });
  await expect(page.locator('app-anime-card').filter({ hasText: 'First title' }).locator(remoteError)).toBeVisible();
  await expect(remoteError).toHaveCount(1);
  await expect(warning).toBeVisible();
  await expect(page.getByText('Saved to AniList.', { exact: false })).toHaveCount(0);
  await expect(button('Paused')).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => readOfflineList(page))
    .toMatchObject({ entries: [{ status: 'CURRENT' }, { status: 'CURRENT' }] });
  await page.evaluate(() => sessionStorage.removeItem('disk-full'));
  await openCard(page, 'Second title');
  await button('Completed').click();
  await expect(button('Completed')).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => readOfflineList(page))
    .toMatchObject({ entries: [{ status: 'PAUSED' }, { status: 'COMPLETED' }] });
  await expect(warning).toHaveCount(0);
  await expect(remoteError).toContainText('First title');
  expect(writes).toEqual([11, 11, 22]);
});

test('shows the list by status and adds an episode with one tap, asking before the last one (4.2, 4.5)', async ({
  page,
}) => {
  const rows = [
    { ...entry(11, 'Bravo', 'CURRENT'), progress: 10 },
    { ...entry(22, 'Alpha', 'CURRENT'), progress: 3 },
    entry(33, 'Charlie', 'PLANNING'),
  ].map((row) => ({ ...row, media: { ...row.media, episodes: 12 } }));
  const writes: Record<string, unknown>[] = [];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection')) {
      return route.fulfill({
        json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: rows }] } } },
      });
    }
    writes.push(variables);
    const row = rows.find((item) => item.id === variables.id)!;
    Object.assign(row, variables.progress === undefined ? {} : { progress: variables.progress });
    Object.assign(row, variables.status === undefined ? {} : { status: variables.status });
    return route.fulfill({ json: { data: { SaveMediaListEntry: row } } });
  });
  await page.goto('/');
  await expect(page.locator('ion-segment-button')).toHaveText([
    'Watching 2',
    'Planning 1',
    'Completed 0',
    'Rewatching 0',
    'Paused 0',
    'Dropped 0',
  ]);
  await expect(page.locator('.card-main .title')).toHaveText(['Alpha', 'Bravo']);
  await expect(page.locator('.card-main .progress')).toHaveText(['3 / 12', '10 / 12']);

  const plus = (title: string) => page.getByRole('button', { name: `Watched one more episode of ${title}` });
  await plus('Alpha').click();
  await plus('Alpha').click();
  await expect(page.locator('.card-main .progress').first()).toHaveText('5 / 12');
  await expect.poll(() => writes).toEqual([{ id: 22, progress: 5 }]);

  await plus('Bravo').click();
  await plus('Bravo').click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Mark as Completed?');
  await ask.getByRole('button', { name: 'Completed' }).click();
  await expect
    .poll(() => writes.slice(1))
    .toEqual([
      { id: 11, progress: 11 },
      { id: 11, progress: 12, status: 'COMPLETED' },
    ]);
  await page.locator('ion-modal.score-sheet').getByRole('button', { name: 'Skip' }).click();
  await expect(page.locator('ion-segment-button').first()).toHaveText('Watching 1');
  await expect(plus('Bravo')).toHaveCount(0);

  await openCard(page, 'Alpha');
  await page.getByRole('button', { name: 'One episode less of Alpha' }).click();
  await expect.poll(() => writes.at(-1)).toEqual({ id: 22, progress: 4 });
  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await expect(page.locator('.card-main .title')).toHaveText(['Charlie']);
});

test('a failed last episode stays on its card and puts no status back (4.2, 4.5)', async ({ page }) => {
  const row = { ...entry(44, 'Delta', 'CURRENT'), progress: 11 };
  row.media = { ...row.media, episodes: 12 } as typeof row.media;
  const writes: Record<string, unknown>[] = [];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection')) {
      return route.fulfill({
        json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: [row] }] } } },
      });
    }
    writes.push(variables);
    return route.fulfill({ status: 503, json: { errors: [{ message: 'Unavailable' }] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Watched one more episode of Delta' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Not now' }).click();
  const card = page.locator('.card', { hasText: 'Delta' });
  await expect(card.getByRole('alert')).toHaveText(/Could not save the episode count/);
  await expect(card.locator('.progress')).toHaveText('11 / 12');
  expect(writes).toEqual([{ id: 44, progress: 12, status: 'CURRENT' }]);
});

test('"Not now" on the last episode keeps the status even when AniList marks it Completed (4.5)', async ({ page }) => {
  const row = { ...entry(55, 'Echo', 'PLANNING'), progress: 11 };
  row.media = { ...row.media, episodes: 12 } as typeof row.media;
  const writes: Record<string, unknown>[] = [];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    if (query.includes('MediaListCollection')) {
      return route.fulfill({
        json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: [row] }] } } },
      });
    }
    writes.push(variables);
    // Like AniList: the last episode marks the title Completed whatever status was sent.
    if (variables.progress !== undefined) Object.assign(row, { progress: variables.progress, status: 'COMPLETED' });
    else Object.assign(row, { status: variables.status });
    return route.fulfill({ json: { data: { SaveMediaListEntry: row } } });
  });
  await page.goto('/');
  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await page.getByRole('button', { name: 'Watched one more episode of Echo' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Mark as Completed?');
  expect(writes).toEqual([]);
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect
    .poll(() => writes)
    .toEqual([
      { id: 55, progress: 12, status: 'PLANNING' },
      { id: 55, status: 'PLANNING' },
    ]);
  await expect(page.locator('ion-segment-button', { hasText: 'Planning' })).toHaveText('Planning 1');
  await expect(page.locator('.card-main .progress')).toHaveText('12 / 12');
});

test('groups each franchise in watch order and names the pieces missing from the list (4.3)', async ({ page }) => {
  const node = (id: number, romaji: string, format: string, year: number) => ({
    id,
    type: 'ANIME',
    format,
    status: 'FINISHED',
    episodes: 12,
    title: { romaji, english: null },
    startDate: { year, month: 1, day: 1 },
  });
  const show = (id: number, title: string, year: number, edges: unknown[]) => ({
    ...entry(id, title, 'PLANNING'),
    media: {
      ...entry(id, title, 'PLANNING').media,
      format: 'TV',
      episodes: 12,
      startDate: { year, month: 1, day: 1 },
      relations: { edges },
    },
  });
  const rows = [
    // Season 3 comes after season 2, which is not in the list but is shown as missing.
    show(3, 'Titan Season 3', 2018, [{ relationType: 'PREQUEL', node: node(102, 'Titan Season 2', 'TV', 2017) }]),
    show(1, 'Titan', 2013, [
      { relationType: 'SEQUEL', node: node(102, 'Titan Season 2', 'TV', 2017) },
      { relationType: 'SUMMARY', node: node(150, 'Titan Chronicle', 'MOVIE', 2020) },
      { relationType: 'SPIN_OFF', node: node(160, 'Titan School', 'TV', 2015) },
    ]),
    show(9, 'Alone', 2020, []),
  ];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    return route.fulfill({
      json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: rows }] } } },
    });
  });
  await page.goto('/');
  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await expect(page.locator('.cards')).toHaveAttribute('aria-label', 'Planning');

  await expect(page.locator('.franchise h3')).toHaveText(['Titan']);
  const titan = page.getByRole('list', { name: 'Titan' });
  await expect(titan.locator('.title')).toHaveText(['Titan', 'Titan Season 3']);
  await expect(titan.locator('.order')).toHaveText(['#1 of 4', '#3 of 4']);
  await expect(page.locator('.missing')).toHaveText(
    'Not in your list: Titan Season 2 (TV) · Titan Chronicle (Movie, recap)',
  );
  // A franchise of one stays a plain card, without a heading or an order.
  await expect(page.getByRole('list', { name: 'Alone' }).locator('.order')).toHaveCount(0);
  await expect(page.locator('.card-main .title')).toHaveText(['Alone', 'Titan', 'Titan Season 3']);
});

test('shows no adult title, in the list or as a missing piece of a franchise (6.4 Γ)', async ({ page }) => {
  const adultNode = {
    id: 170,
    type: 'ANIME',
    isAdult: true,
    format: 'OVA',
    status: 'FINISHED',
    episodes: 2,
    title: { romaji: 'Adult Extra', english: null },
    startDate: { year: 2015, month: 1, day: 1 },
  };
  const rows = [
    {
      ...entry(1, 'Family Show', 'PLANNING'),
      media: {
        ...entry(1, 'Family Show', 'PLANNING').media,
        isAdult: false,
        relations: { edges: [{ relationType: 'SIDE_STORY', node: adultNode }] },
      },
    },
    { ...entry(2, 'Adult Show', 'PLANNING'), media: { ...entry(2, 'Adult Show', 'PLANNING').media, isAdult: true } },
  ];
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    return route.fulfill({
      json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: rows }] } } },
    });
  });
  await page.goto('/');
  await expect(page.getByText('1 anime · updated today')).toBeVisible();
  await page.locator('ion-segment-button', { hasText: 'Planning' }).click();
  await expect(page.locator('.card-main .title')).toHaveText(['Family Show']);
  await expect(page.locator('.missing')).toHaveCount(0);
  const box = page.getByRole('search', { name: 'Search your list' }).getByRole('searchbox');
  await box.pressSequentially('Adult', { delay: 40 });
  await expect(page.getByText(/Nothing in your list matches/)).toBeVisible();
});

test('shows when the next episode airs on the Watching cards, with no extra AniList call (B2.1)', async ({ page }) => {
  const now = Date.UTC(2026, 11, 8, 10, 0);
  const hour = 3600_000;
  await page.clock.install({ time: now });
  const show = (id: number, title: string, airingAt: number) => {
    const row = entry(id, title, 'CURRENT');
    return {
      ...row,
      progress: 7,
      updatedAt: Math.floor(now / 1000) - 60,
      media: {
        ...row.media,
        episodes: 12,
        status: 'RELEASING',
        nextAiringEpisode: { episode: 8, airingAt: Math.floor(airingAt / 1000) },
      },
    };
  };
  const entries = [show(11, 'Weekly show', now + 2 * 24 * hour + 4 * hour), show(22, 'Aired show', now - 5 * hour)];
  const calls = { viewer: 0, list: 0, other: 0 };
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = route.request().postDataJSON();
    if (query.includes('Viewer')) {
      calls.viewer++;
      return route.fulfill({ json: { data: { Viewer: { id: 5, name: 'Demo' } } } });
    }
    if (query.includes('MediaListCollection')) {
      calls.list++;
      return route.fulfill({ json: { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } } });
    }
    calls.other++;
    return route.fulfill({ status: 500, json: {} });
  });
  await page.goto('/');
  const line = (title: string) => page.locator('app-anime-card').filter({ hasText: title }).locator('.airing');
  await expect(line('Weekly show')).toHaveText('Ep 8 in 2d 4h');
  await expect(line('Aired show')).toHaveText('Ep 8 out');
  await expect(page.locator('app-anime-card').filter({ hasText: 'Aired show' }).locator('.new')).toBeVisible();
  await expect(page.locator('app-anime-card').filter({ hasText: 'Weekly show' }).locator('.new')).toHaveCount(0);
  await page.clock.fastForward(60_000);
  await expect(line('Weekly show')).toHaveText('Ep 8 in 2d 3h');
  expect(calls).toEqual({ viewer: 1, list: 1, other: 0 });
});
