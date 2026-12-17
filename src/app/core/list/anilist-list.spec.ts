import { UnauthorizedError } from '../auth/anilist-viewer';

import { addEntry, fetchChanges, fetchList, RateLimitedError, saveStatus, searchAnime } from './anilist-list';

const raw = (id: number, updatedAt = 100) => ({
  id,
  status: 'CURRENT',
  progress: 3,
  repeat: null,
  updatedAt,
  score: 8.5,
  startedAt: { year: 2025, month: null, day: null },
  completedAt: null,
  media: {
    id: id * 10,
    format: 'TV',
    episodes: 12,
    status: 'RELEASING',
    season: 'FALL',
    seasonYear: 2026,
    title: { romaji: `Romaji ${id}`, english: null },
    coverImage: { large: `https://s4.anilist.co/${id}.jpg` },
    nextAiringEpisode: { episode: 4, airingAt: 1_800_000_000 },
  },
});

const page = (entries: unknown[], hasNextChunk = false) => ({
  data: { MediaListCollection: { hasNextChunk, lists: [{ entries }] } },
});

function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: { chunk: number; userId: number; auth: string }[] = [];
  const fn = (async (_url: string, init: RequestInit) => {
    const { variables } = JSON.parse(String(init.body)) as { variables: { chunk: number; userId: number } };
    calls.push({ ...variables, auth: (init.headers as Record<string, string>)['Authorization'] });
    const next = responses.shift()!;
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('fetchList', () => {
  it.each([
    { ...page([raw(1)]), errors: [{ message: 'Group unavailable' }] },
    { data: { MediaListCollection: { hasNextChunk: false, lists: null } } },
    { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: null }] } } },
    { data: { MediaListCollection: { hasNextChunk: null, lists: [] } } },
  ])('rejects an incomplete final chunk instead of returning the earlier rows', async (body) => {
    const { fn } = fakeFetch([
      { status: 200, body: page([raw(2)], true) },
      { status: 200, body },
    ]);
    await expect(fetchList('tok', 7, fn, 0)).rejects.toThrow();
  });

  it('accepts a complete empty list', async () => {
    const { fn } = fakeFetch([{ status: 200, body: page([]) }]);
    await expect(fetchList('tok', 7, fn)).resolves.toEqual([]);
  });
  it('reads the whole list in one call and maps the fields', async () => {
    const { fn, calls } = fakeFetch([{ status: 200, body: page([raw(1), raw(2)]) }]);
    const entries = await fetchList('tok', 7, fn);
    expect(calls).toEqual([{ chunk: 1, userId: 7, perChunk: 500, auth: 'Bearer tok' } as never]);
    expect(entries.length).toBe(2);
    expect(entries[0]).toEqual({
      id: 1,
      status: 'CURRENT',
      progress: 3,
      score: 8.5,
      startedAt: { year: 2025, month: null, day: null },
      completedAt: null,
      repeat: 0,
      updatedAt: 100,
      media: {
        id: 10,
        title: { romaji: 'Romaji 1', english: null },
        cover: 'https://s4.anilist.co/1.jpg',
        format: 'TV',
        episodes: 12,
        status: 'RELEASING',
        season: 'FALL',
        seasonYear: 2026,
        nextEpisode: { episode: 4, airingAt: 1_800_000_000 },
        startDate: null,
        relations: [],
        genres: [],
        tags: [],
        averageScore: null,
        duration: null,
      },
    });
  });

  it('keeps the related anime of each entry, never manga or broken edges (task 4.3)', async () => {
    const node = (id: number, type: string) => ({
      id,
      type,
      format: 'TV',
      status: 'FINISHED',
      episodes: 12,
      title: { romaji: `Related ${id}`, english: null },
      startDate: { year: 2020, month: 4, day: null },
    });
    const withRelations = {
      ...raw(1),
      media: {
        ...raw(1).media,
        startDate: { year: 2019, month: 1, day: 5 },
        relations: {
          edges: [
            { relationType: 'SEQUEL', node: node(20, 'ANIME') },
            { relationType: 'SOURCE', node: node(30, 'MANGA') },
            { relationType: null, node: node(40, 'ANIME') },
            { relationType: 'SIDE_STORY', node: null },
            null,
          ],
        },
      },
    };
    const { fn } = fakeFetch([{ status: 200, body: page([withRelations]) }]);
    const [entry] = await fetchList('tok', 7, fn);
    expect(entry.media.startDate).toEqual({ year: 2019, month: 1, day: 5 });
    expect(entry.media.relations).toEqual([
      {
        type: 'SEQUEL',
        media: {
          id: 20,
          title: { romaji: 'Related 20', english: null },
          format: 'TV',
          status: 'FINISHED',
          episodes: 12,
          startDate: { year: 2020, month: 4, day: null },
        },
      },
    ]);
  });

  it('keeps the fields of the suggestion rules, and drops tags without a name or rank', async () => {
    let query = '';
    const withRules = {
      ...raw(1),
      media: {
        ...raw(1).media,
        genres: ['Action', null, ''],
        tags: [{ name: 'Gore', rank: 80 }, { name: null, rank: 50 }, { name: 'Time Skip', rank: null }, null],
        averageScore: 84,
        duration: null,
      },
    };
    const fn = (async (_url: string, init: RequestInit) => {
      query = (JSON.parse(String(init.body)) as { query: string }).query;
      return new Response(JSON.stringify(page([withRules])), { status: 200 });
    }) as unknown as typeof fetch;
    const [entry] = await fetchList('tok', 7, fn);
    expect(query).toContain('tags { name rank }');
    expect(query).not.toContain('description');
    expect(entry.media.genres).toEqual(['Action']);
    expect(entry.media.tags).toEqual([{ name: 'Gore', rank: 80 }]);
    expect(entry.media.averageScore).toBe(84);
    expect(entry.media.duration).toBeNull();
  });

  it('leaves out adult titles, as entries and as related anime, and asks AniList which ones they are (6.4 Γ)', async () => {
    const adult = { ...raw(2), media: { ...raw(2).media, isAdult: true } };
    const related = (id: number, isAdult: boolean) => ({
      relationType: 'SEQUEL',
      node: {
        id,
        type: 'ANIME',
        isAdult,
        format: 'TV',
        status: 'FINISHED',
        episodes: 12,
        title: { romaji: 'R', english: null },
        startDate: null,
      },
    });
    const kept = {
      ...raw(1),
      media: { ...raw(1).media, isAdult: false, relations: { edges: [related(20, true), related(21, false)] } },
    };
    const { fn } = fakeFetch([{ status: 200, body: page([kept, adult]) }]);
    let sent = '';
    const entries = await fetchList('tok', 7, ((url: string, init: RequestInit) => {
      sent = (JSON.parse(String(init.body)) as { query: string }).query;
      return fn(url, init);
    }) as unknown as typeof fetch);
    expect(entries.map((e) => e.id)).toEqual([1]);
    expect(entries[0].media.relations?.map((r) => r.media.id)).toEqual([21]);
    expect(sent).toMatch(/media \{\s+id isAdult/);
    expect(sent).toMatch(/node \{ id type isAdult/);
  });

  it('asks for relations with the version that names every relation type', async () => {
    let query = '';
    const fn = (async (_url: string, init: RequestInit) => {
      query = (JSON.parse(String(init.body)) as { query: string }).query;
      return new Response(JSON.stringify(page([])), { status: 200 });
    }) as unknown as typeof fetch;
    await fetchList('tok', 7, fn);
    expect(query).toContain('relationType(version: 2)');
  });

  it('asks for the next chunk while AniList says there is one, and keeps each entry once', async () => {
    const { fn, calls } = fakeFetch([
      { status: 200, body: page([raw(1), raw(2)], true) },
      { status: 200, body: page([raw(2), raw(3)]) },
    ]);
    const entries = await fetchList('tok', 7, fn, 0);
    expect(calls.map((c) => c.chunk)).toEqual([1, 2]);
    expect(entries.map((e) => e.id)).toEqual([1, 2, 3]);
  });

  it('skips entries whose media AniList no longer returns', async () => {
    const { fn } = fakeFetch([{ status: 200, body: page([{ ...raw(1), media: null }, raw(2)]) }]);
    expect((await fetchList('tok', 7, fn)).map((e) => e.id)).toEqual([2]);
  });

  it('throws UnauthorizedError on 401 and on an invalid-token error', async () => {
    await expect(fetchList('tok', 7, fakeFetch([{ status: 401, body: {} }]).fn)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    const invalid = { errors: [{ message: 'Invalid token' }] };
    await expect(fetchList('tok', 7, fakeFetch([{ status: 400, body: invalid }]).fn)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('throws RateLimitedError on 429 and does not retry', async () => {
    const { fn, calls } = fakeFetch([{ status: 429, body: {} }]);
    await expect(fetchList('tok', 7, fn)).rejects.toBeInstanceOf(RateLimitedError);
    expect(calls.length).toBe(1);
  });

  it('throws a plain error on a server error', async () => {
    const { fn } = fakeFetch([{ status: 500, body: { errors: [{ message: 'down' }] } }]);
    await expect(fetchList('tok', 7, fn)).rejects.toThrow('AniList list request failed (500).');
  });
});

const changesPage = (entries: unknown[], hasNextPage = false) => ({
  data: { Page: { pageInfo: { hasNextPage }, mediaList: entries } },
});

describe('saveStatus', () => {
  it('updates an existing entry by id and asks for its confirmed list fields', async () => {
    const send = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body));
      expect(sent.query).toContain('SaveMediaListEntry(id: $id, status: $status)');
      expect(sent.variables).toEqual({ id: 3, status: 'PAUSED' });
      expect(sent.query).toContain('completedAt');
      return Response.json({ data: { SaveMediaListEntry: { ...raw(3), status: 'PAUSED' } } });
    });
    const result = await saveStatus('tok', 3, 'PAUSED', send, {});
    expect(result).toMatchObject({
      id: 3,
      status: 'PAUSED',
      score: 8.5,
      startedAt: { year: 2025, month: null, day: null },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    { data: { SaveMediaListEntry: null } },
    { data: { SaveMediaListEntry: raw(2) } },
    { data: { SaveMediaListEntry: { ...raw(3), status: 'PLANNING' } } },
    { data: { SaveMediaListEntry: raw(3) }, errors: [{ message: 'Incomplete result' }] },
  ])('requires a complete confirmation for the requested entry and status', async (body) => {
    await expect(saveStatus('tok', 3, 'CURRENT', async () => Response.json(body), {})).rejects.toThrow();
  });
});

function pagesFetch(pages: unknown[]) {
  const asked: number[] = [];
  const fn = (async (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body)) as { query: string; variables: { page: number } };
    expect(query).toContain('sort: UPDATED_TIME_DESC');
    asked.push(variables.page);
    return new Response(JSON.stringify(pages[variables.page - 1]), { status: 200 });
  }) as unknown as typeof fetch;
  return { fn, asked };
}

describe('fetchChanges', () => {
  it('rejects a partial changes page instead of advancing the watermark', async () => {
    const { fn } = pagesFetch([{ ...changesPage([raw(1, 300)]), errors: [{ message: 'Partial page' }] }]);
    await expect(fetchChanges('tok', 7, 200, fn, 0)).rejects.toThrow();
  });
  it('returns the entries changed since the watermark, the same second included, and stops at the first older one', async () => {
    const { fn, asked } = pagesFetch([
      changesPage([raw(1, 300), raw(2, 200), raw(3, 200), raw(4, 199), raw(5, 400)], true),
    ]);
    const changed = await fetchChanges('tok', 7, 200, fn, 0);
    expect(changed?.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(asked).toEqual([1]);
  });

  it('reads the next page while every entry on it is new enough', async () => {
    const { fn, asked } = pagesFetch([changesPage([raw(1, 300)], true), changesPage([raw(2, 250), raw(3, 100)], true)]);
    expect((await fetchChanges('tok', 7, 200, fn, 0))?.map((e) => e.id)).toEqual([1, 2]);
    expect(asked).toEqual([1, 2]);
  });

  it('stops when AniList has no more pages', async () => {
    const { fn, asked } = pagesFetch([changesPage([raw(1, 300)])]);
    expect((await fetchChanges('tok', 7, 200, fn, 0))?.map((e) => e.id)).toEqual([1]);
    expect(asked).toEqual([1]);
  });

  it('returns null after 10 pages of changes, so the caller fetches the whole list', async () => {
    const pages = Array.from({ length: 11 }, (_, i) => changesPage([raw(i + 1, 300)], true));
    const { fn, asked } = pagesFetch(pages);
    expect(await fetchChanges('tok', 7, 200, fn, 0)).toBeNull();
    expect(asked.length).toBe(10);
  });

  it('skips a changed entry whose media AniList no longer returns', async () => {
    const { fn } = pagesFetch([changesPage([{ ...raw(1, 300), media: null }, raw(2, 300)])]);
    expect((await fetchChanges('tok', 7, 200, fn, 0))?.map((e) => e.id)).toEqual([2]);
  });

  it('leaves out a changed adult title (6.4 Γ)', async () => {
    const adult = { ...raw(1, 300), media: { ...raw(1, 300).media, isAdult: true } };
    const { fn } = pagesFetch([changesPage([adult, raw(2, 300)])]);
    expect((await fetchChanges('tok', 7, 200, fn, 0))?.map((e) => e.id)).toEqual([2]);
  });

  it('throws like fetchList on 401 and 429', async () => {
    await expect(fetchChanges('tok', 7, 0, fakeFetch([{ status: 401, body: {} }]).fn)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    await expect(fetchChanges('tok', 7, 0, fakeFetch([{ status: 429, body: {} }]).fn)).rejects.toBeInstanceOf(
      RateLimitedError,
    );
  });
});

describe('searchAnime', () => {
  it('asks for one page of 20 without adult titles and maps the anime', async () => {
    let sent: { query: string; variables: Record<string, unknown> } | undefined;
    const fn = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return Response.json({ data: { Page: { media: [raw(1).media, null] } } });
    }) as unknown as typeof fetch;
    const found = await searchAnime('tok', 'frieren', fn);
    expect(sent?.variables).toEqual({ search: 'frieren', perPage: 20 });
    expect(sent?.query).toContain('isAdult: false');
    expect(sent?.query).toContain('sort: SEARCH_MATCH');
    expect(found).toEqual([expect.objectContaining({ id: 10, cover: 'https://s4.anilist.co/1.jpg', format: 'TV' })]);
  });

  it('rejects an incomplete answer and passes on 429', async () => {
    const { fn } = fakeFetch([{ status: 200, body: { data: { Page: { media: null } } } }]);
    await expect(searchAnime('tok', 'x', fn)).rejects.toThrow('incomplete');
    const busy = fakeFetch([{ status: 429, body: {} }]);
    await expect(searchAnime('tok', 'x', busy.fn)).rejects.toBeInstanceOf(RateLimitedError);
  });
});

describe('addEntry', () => {
  it('creates the entry by media id and returns it with its new entry id', async () => {
    const fn = (async (_url: string, init: RequestInit) => {
      const { variables } = JSON.parse(String(init.body));
      expect(variables).toEqual({ mediaId: 10, status: 'PLANNING' });
      return Response.json({ data: { SaveMediaListEntry: { ...raw(1), status: 'PLANNING' } } });
    }) as unknown as typeof fetch;
    await expect(addEntry('tok', 10, 'PLANNING', fn)).resolves.toMatchObject({ id: 1, status: 'PLANNING' });
  });

  it('rejects an answer for another anime or status', async () => {
    const fn = (async () => Response.json({ data: { SaveMediaListEntry: raw(1) } })) as unknown as typeof fetch;
    await expect(addEntry('tok', 10, 'PLANNING', fn)).rejects.toThrow('did not confirm');
  });
});
