import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import type { Viewer } from '../auth/anilist-viewer';
import type { AuthStatus } from '../auth/auth.service';
import { AuthService } from '../auth/auth.service';

import { CACHE_VERSION, ListStore, type CachedList } from './list-store';
import { ListService } from './list.service';

/** The score from the app (B1.1). */
describe('ListService changing the score (B1.1)', () => {
  const me = { id: 7, name: 'me' };
  const entry = (id: number, score = 0) => ({
    id,
    status: 'CURRENT',
    progress: 1,
    repeat: 0,
    updatedAt: 50,
    score,
    media: { id: id + 100, title: { romaji: 'x', english: null }, coverImage: null },
  });

  class FakeStore {
    needsRefresh = false;
    saved: CachedList | null = null;
    async read() {
      return this.needsRefresh ? null : this.saved;
    }
    async write(list: CachedList, keepMarker = false) {
      this.saved = list;
      this.needsRefresh = keepMarker;
    }
    async markBeforeEdit() {
      this.needsRefresh = true;
    }
    async clearMarker() {
      this.needsRefresh = false;
    }
    async invalidate() {
      this.needsRefresh = true;
    }
    async delete() {
      this.saved = null;
      this.needsRefresh = false;
    }
  }

  let store: FakeStore;
  let list: ListService;
  let sent: { query: string; variables: Record<string, unknown> }[];
  let expired: number;

  /** Answers as AniList does: the whole entry, with the score on the 0–10 scale the app asks for. */
  const confirm = async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    sent.push(body);
    return Response.json({
      data: { SaveMediaListEntry: entry(body.variables.id, body.variables.scoreRaw / 10) },
    });
  };
  const score = (id: number) => list.entries()?.find((item) => item.id === id)?.score;

  beforeEach(async () => {
    sent = [];
    expired = 0;
    store = new FakeStore();
    store.saved = {
      version: CACHE_VERSION,
      sessionId: 'test-session',
      userId: me.id,
      fetchedAt: Date.now(),
      checkedAt: Date.now(),
      watermark: 50,
      entries: [entry(1), entry(2, 6)] as never,
    };
    const auth = {
      sessionId: signal('test-session'),
      status: signal<AuthStatus>('signedIn'),
      viewer: signal<Viewer | null>(me),
      accessToken: () => 'tok',
      expire: async () => void expired++,
      loadViewer: async () => undefined,
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: ListStore, useValue: store },
      ],
    });
    list = TestBed.inject(ListService);
    TestBed.tick();
    await list.sync(me.id);
  });

  it('sends the score alone, out of 100, and keeps what AniList confirms', async () => {
    list.useFetch(confirm as typeof fetch);
    expect(await list.changeScore(1, 8)).toBe(true);
    expect(sent.map((body) => body.variables)).toEqual([{ id: 1, scoreRaw: 80 }]);
    expect(sent[0].query).toContain('scoreRaw: $scoreRaw');
    expect(score(1)).toBe(8);
    expect(store.saved?.entries[0].score).toBe(8);
    expect(store.saved?.watermark).toBe(50);
    expect(list.scoreEdits().size).toBe(0);
    expect(store.needsRefresh).toBe(false);
  });

  it('sends only the last of quick taps, and shows it at once', async () => {
    list.useFetch(confirm as typeof fetch);
    const taps = [list.changeScore(1, 7), list.changeScore(1, 9)];
    expect(list.shownScore(list.entries()![0])).toBe(9);
    expect(await Promise.all(taps)).toEqual([false, true]);
    expect(sent.map((body) => body.variables['scoreRaw'])).toEqual([90]);
  });

  it('takes a score away with 0', async () => {
    list.useFetch(confirm as typeof fetch);
    expect(await list.changeScore(2, 0)).toBe(true);
    expect(sent.map((body) => body.variables)).toEqual([{ id: 2, scoreRaw: 0 }]);
    expect(score(2)).toBe(0);
  });

  it('sends nothing for the score it already has, or for one that does not exist', async () => {
    list.useFetch(confirm as typeof fetch);
    expect(await list.changeScore(2, 6)).toBe(true);
    for (const wrong of [-1, 11, 7.5, NaN]) expect(await list.changeScore(1, wrong)).toBe(false);
    expect(await list.changeScore(99, 8)).toBe(false);
    expect(sent).toEqual([]);
  });

  it('keeps the confirmed score and explains a failure, then a retry succeeds', async () => {
    list.useFetch(async () => Response.json({ errors: [{ message: 'Unavailable' }] }, { status: 503 }));
    expect(await list.changeScore(2, 9)).toBe(false);
    expect(list.shownScore(list.entries()![1])).toBe(6);
    expect(list.scoreEdits().get(2)).toMatchObject({ problem: true, pending: null });
    list.useFetch(confirm as typeof fetch);
    expect(await list.changeScore(2, 9)).toBe(true);
    expect(list.scoreEdits().size).toBe(0);
  });

  it('a saved score does not hide that Completed or a status failed', async () => {
    list.useFetch(async () => Response.json({}, { status: 503 }));
    expect(await list.changeProgress(1, 2, 'COMPLETED')).toBe(false);
    await list.changeStatus(1, 'PAUSED');
    list.useFetch(confirm as typeof fetch);
    expect(await list.changeScore(1, 8)).toBe(true);
    expect(list.progressEdits().get(1)?.problem).toBe(true);
    expect(list.statusEdits().get(1)?.problem).toBe(true);
    expect(list.scoreEdits().size).toBe(0);
  });

  it('a saved score clears the problem of an edit that did arrive', async () => {
    list.useFetch(async () => {
      throw new Error('Lost reply');
    });
    await list.changeProgress(1, 2);
    list.useFetch(async () => Response.json({ data: { SaveMediaListEntry: { ...entry(1, 8), progress: 2 } } }));
    expect(await list.changeScore(1, 8)).toBe(true);
    expect(list.progressEdits().size).toBe(0);
  });

  it('saved episodes or a saved status do not hide that the score failed', async () => {
    list.useFetch(async () => Response.json({}, { status: 503 }));
    await list.changeScore(1, 8);
    list.useFetch(async () => Response.json({ data: { SaveMediaListEntry: { ...entry(1), progress: 2 } } }));
    expect(await list.changeProgress(1, 2)).toBe(true);
    expect(list.scoreEdits().get(1)?.problem).toBe(true);
    list.useFetch(async () => Response.json({ data: { SaveMediaListEntry: { ...entry(1), status: 'PAUSED' } } }));
    await list.changeStatus(1, 'PAUSED');
    expect(list.scoreEdits().get(1)?.problem).toBe(true);
  });

  it('after a lost reply keeps the marker, and allows going back to the score shown', async () => {
    list.useFetch(async () => {
      throw new Error('Lost reply');
    });
    await list.changeScore(2, 9);
    expect(store.needsRefresh).toBe(true);
    list.useFetch(confirm as typeof fetch);
    expect(await list.changeScore(2, 6)).toBe(true);
    expect(sent.map((body) => body.variables['scoreRaw'])).toEqual([60]);
    expect(store.needsRefresh).toBe(false);
  });

  it('a full refresh settles a score whose reply was lost', async () => {
    list.useFetch(async () => {
      throw new Error('Lost reply');
    });
    await list.changeScore(2, 9);
    list.useFetch(async () =>
      Response.json({
        data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: [entry(1), entry(2, 9)] }] } },
      }),
    );
    await list.refresh();
    expect(score(2)).toBe(9);
    expect(list.scoreEdits().size).toBe(0);
    expect(store.needsRefresh).toBe(false);
  });

  it('says AniList is busy on 429, with no marker left behind', async () => {
    list.useFetch(async () => Response.json({}, { status: 429, headers: { 'Retry-After': '1' } }));
    await list.changeScore(1, 5);
    expect(list.scoreEdits().get(1)?.message).toContain('busy');
    expect(store.needsRefresh).toBe(false);
  });

  it('rejects an answer that kept another score', async () => {
    list.useFetch(async () => Response.json({ data: { SaveMediaListEntry: entry(1, 3) } }));
    expect(await list.changeScore(1, 8)).toBe(false);
    expect(list.scoreEdits().get(1)?.problem).toBe(true);
    expect(score(1)).toBe(0);
  });

  it('never sends a queued score after sign-out', async () => {
    list.useFetch(confirm as typeof fetch);
    const tap = list.changeScore(1, 8);
    await list.clear();
    expect(await tap).toBe(false);
    expect(sent).toEqual([]);
    expect(list.scoreEdits().size).toBe(0);
  });

  it('signs out when AniList refuses the token', async () => {
    list.useFetch(async () => Response.json({}, { status: 401 }));
    await list.changeScore(1, 8);
    expect(expired).toBe(1);
  });
});
