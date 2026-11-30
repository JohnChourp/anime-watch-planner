import { TestBed } from '@angular/core/testing';

import { anilistGate } from '../anilist/anilist-gate';
import { AuthService } from '../auth/auth.service';

import { SearchService } from './search.service';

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
