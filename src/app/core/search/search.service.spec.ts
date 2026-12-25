import { TestBed } from '@angular/core/testing';

import { anilistGate } from '../anilist/anilist-gate';
import { AuthService } from '../auth/auth.service';
import { DEMO_TOKEN } from '../demo/demo-session';

import { searchable, SearchService } from './search.service';

const media = (id: number) => ({
  id,
  format: 'TV',
  episodes: 12,
  status: 'FINISHED',
  season: null,
  seasonYear: 2023,
  title: { romaji: `Anime ${id}`, english: null },
  coverImage: null,
  nextAiringEpisode: null,
});

describe('SearchService', () => {
  let search: SearchService;
  let expired: number;

  afterEach(() => anilistGate.reset());

  beforeEach(() => {
    expired = 0;
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { accessToken: () => 'tok', expire: async () => expired++ } }],
    });
    search = TestBed.inject(SearchService);
  });

  it('starts with no answers after another sign-in, so the demo’s never show as AniList’s (6.4 Β)', async () => {
    let token = DEMO_TOKEN;
    TestBed.inject(AuthService).accessToken = () => token;
    search.useFetch(vi.fn(async () => Response.json({ data: { Page: { media: [media(1)] } } })));
    await search.search('harbor');
    expect(search.results()).toHaveLength(1);
    token = 'tok';
    search.useFetch(vi.fn(async () => Response.json({ data: { Page: { media: [media(2)] } } })));
    const searching = search.search('harbor');
    expect(search.results()).toEqual([]);
    await searching;
    expect(search.results()[0].id).toBe(2);
  });

  it('drops a search that newer text replaced while the gate was waiting, and says how long it waits', async () => {
    search.useFetch(vi.fn(async () => new Response('{}', { status: 429, headers: { 'Retry-After': '5' } })));
    await search.search('one piece');
    const sleeps: number[] = [];
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms: number) => {
      sleeps.push(ms);
      fn();
      return 0;
    }) as never);
    const sent: string[] = [];
    search.useFetch(
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)).variables.search);
        return Response.json({ data: { Page: { media: [media(1)] } } });
      }),
    );
    const messages: (string | null)[] = [];
    const old = search.search('one pie');
    messages.push(search.message());
    const newer = search.search('one piece film');
    await Promise.all([old, newer]);
    vi.restoreAllMocks();
    expect(sent).toEqual(['one piece film']);
    expect(search.results().map((m) => m.id)).toEqual([1]);
    expect(search.message()).toBeNull();
    expect(sleeps.length).toBeGreaterThan(0);
  });

  it('accepts 2 characters only in Japanese, Chinese or Korean', () => {
    expect(searchable('銀魂')).toBe(true);
    expect(searchable('fr')).toBe(false);
    expect(searchable(' fri ')).toBe(true);
  });

  it('clears old results when there is no token', async () => {
    search.useFetch(vi.fn(async () => Response.json({ data: { Page: { media: [media(1)] } } })));
    await search.search('frieren');
    TestBed.inject(AuthService).accessToken = () => null;
    await search.search('naruto');
    expect(search.results()).toEqual([]);
    expect(search.state()).toBe('idle');
  });

  it('sends nothing for under 3 letters', async () => {
    const send = vi.fn();
    search.useFetch(send);
    await search.search('  fr ');
    expect(send).not.toHaveBeenCalled();
    expect(search.state()).toBe('idle');
  });

  it('asks AniList once per text, ignoring case and extra spaces', async () => {
    const send = vi.fn(async () => Response.json({ data: { Page: { media: [media(1)] } } }));
    search.useFetch(send);
    await search.search('Frieren');
    await search.search('  frieren ');
    expect(send).toHaveBeenCalledTimes(1);
    expect(search.results().map((m) => m.id)).toEqual([1]);
    expect(search.state()).toBe('done');
  });

  it('shows only the answer to the newest text', async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    search.useFetch(
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const { search: text } = JSON.parse(String(init?.body)).variables;
        if (text === 'one piece') await slow;
        return Response.json({ data: { Page: { media: [media(text === 'one piece' ? 1 : 2)] } } });
      }),
    );
    const old = search.search('one piece');
    const newer = search.search('frieren');
    release();
    await Promise.all([old, newer]);
    expect(search.results().map((m) => m.id)).toEqual([2]);
  });

  it('says AniList is busy on 429 and signs out on 401', async () => {
    search.useFetch(vi.fn(async () => new Response('{}', { status: 429 })));
    await search.search('frieren');
    expect(search.message()).toContain('busy');
    anilistGate.reset(); // The 429 made the gate wait 60 s.
    search.useFetch(vi.fn(async () => new Response('{}', { status: 401 })));
    await search.search('naruto');
    expect(expired).toBe(1);
  });
});
