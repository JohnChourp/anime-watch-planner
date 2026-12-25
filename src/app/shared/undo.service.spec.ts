import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertController, ToastController } from '@ionic/angular';

import { anilistGate } from '../core/anilist/anilist-gate';
import type { Viewer } from '../core/auth/anilist-viewer';
import { AuthService, type AuthStatus } from '../core/auth/auth.service';
import type { ListEntry, ListStatus } from '../core/list/anilist-list';
import { CACHE_VERSION, ListStore, type CachedList } from '../core/list/list-store';
import { ListService } from '../core/list/list.service';

import { UndoService } from './undo.service';

const TODAY = { year: 2026, month: 12, day: 25 };
const MARCH = { year: 2026, month: 3, day: 1 };
const NONE = { year: null, month: null, day: null };

/** Undo of each change of the list (B1.6), with the real list service and an AniList that acts as the real one. */
describe('UndoService (B1.6)', () => {
  const me = { id: 7, name: 'me' };
  const entry = (id: number, values: Partial<ListEntry> = {}) => ({
    id,
    status: 'CURRENT' as ListStatus,
    progress: 9,
    score: 0,
    repeat: 0,
    startedAt: MARCH,
    completedAt: NONE,
    updatedAt: 50,
    media: { id: id + 100, title: { romaji: 'x', english: null }, coverImage: null, episodes: 12 },
    ...values,
  });
  type Raw = ReturnType<typeof entry>;

  class FakeStore {
    needsRefresh = false;
    saved: CachedList | null = null;
    read = async () => (this.needsRefresh ? null : this.saved);
    write = async (list: CachedList, keepMarker = false) => {
      this.saved = list;
      this.needsRefresh = keepMarker;
    };
    markBeforeEdit = async () => void (this.needsRefresh = true);
    clearMarker = async () => void (this.needsRefresh = false);
    invalidate = async () => void (this.needsRefresh = true);
    delete = async () => void (this.saved = null);
  }

  interface Toast {
    options: { header: string; message: string; buttons: { text: string; handler: () => void }[] };
    open: boolean;
    /** A tap on Undo; Ionic then closes the message. */
    press: () => void;
  }

  let anilist: Map<number, Raw>;
  let sent: Record<string, unknown>[];
  /** AniList completes a title at its last episode, whatever status it was sent (4.5). */
  let stubborn: boolean;
  /** AniList does not empty a date. */
  let keepsDates: boolean;
  let fail: () => Response | null;
  let store: FakeStore;
  let list: ListService;
  let undo: UndoService;
  let toasts: Toast[];
  let alerts: { header: string; message: string }[];

  const fetchFn = async (_url: unknown, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init?.body));
    if (!query.includes('SaveMediaListEntry')) {
      return Response.json({
        data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries: [...anilist.values()] }] } },
      });
    }
    sent.push(variables);
    const failure = fail();
    if (failure) return failure;
    const { id, scoreRaw, ...given } = variables;
    const before = anilist.get(id)!;
    const after = { ...before, ...given, ...(scoreRaw === undefined ? {} : { score: scoreRaw / 10 }) } as Raw;
    const atEnd = given.progress === 12 && before.progress !== 12 && (stubborn || !given.status);
    if (atEnd || (given.status === 'COMPLETED' && before.status !== 'COMPLETED')) {
      Object.assign(after, { status: 'COMPLETED', progress: 12 });
      if (stubborn || !given.completedAt) after.completedAt = TODAY as never;
      if (before.status === 'REPEATING' && given.repeat === undefined) after.repeat = before.repeat + 1;
    }
    if (after.startedAt?.year == null && given.progress && !given.startedAt) after.startedAt = TODAY as never;
    if (keepsDates && after.completedAt?.year == null) after.completedAt = before.completedAt;
    anilist.set(id, after);
    return Response.json({ data: { SaveMediaListEntry: after } });
  };

  const start = async (...entries: Raw[]) => {
    anilist = new Map(entries.map((item) => [item.id, item]));
    store.saved = {
      version: CACHE_VERSION,
      sessionId: 'test-session',
      userId: me.id,
      fetchedAt: Date.now(),
      checkedAt: Date.now(),
      watermark: 50,
      entries: structuredClone(entries) as never,
    };
    list = TestBed.inject(ListService);
    list.useFetch(fetchFn as typeof fetch);
    undo = TestBed.inject(UndoService);
    TestBed.tick();
    await list.sync(me.id);
  };
  const now = (id = 1) => list.entries()!.find((item) => item.id === id)!;
  /** A card on the screen. */
  const cardAt = (top: number, bottom: number) =>
    ({ getBoundingClientRect: () => ({ top, bottom }) }) as unknown as HTMLElement;
  const card = cardAt(300, 380);
  /** As the card does it: the count shown before the tap goes along. */
  const step = (by: 1 | -1, id = 1, status?: ListStatus) => {
    const from = list.shownProgress(now(id));
    return undo.track(`Title ${id}`, (saved) => list.changeProgress(id, from + by, status, saved), { from, card });
  };
  const choose = (status: ListStatus, id = 1) =>
    undo.track(`Title ${id}`, (saved) => list.changeStatus(id, status, saved));
  const score = (value: number, id = 1) => undo.track(`Title ${id}`, (saved) => list.changeScore(id, value, saved));
  const message = () => toasts.at(-1)?.options.message;
  const idle = () => vi.waitFor(() => expect(edits()).toBe(0));
  const edits = () =>
    [list.statusEdits(), list.progressEdits(), list.scoreEdits()].flatMap((map) =>
      [...map.values()].filter((edit) => edit.pending !== null),
    ).length;
  /** Presses Undo and waits until its write has ended. */
  const press = async () => {
    TestBed.tick();
    expect(toasts.at(-1)?.open).toBe(true);
    sent = [];
    toasts.at(-1)!.press();
    await idle();
  };

  beforeEach(() => {
    sent = [];
    toasts = [];
    alerts = [];
    stubborn = false;
    keepsDates = false;
    fail = () => null;
    store = new FakeStore();
    anilistGate.reset();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const auth = {
      sessionId: signal('test-session'),
      status: signal<AuthStatus>('signedIn'),
      viewer: signal<Viewer | null>(me),
      accessToken: () => 'tok',
      expire: async () => undefined,
      loadViewer: async () => undefined,
    };
    const create = async (options: Toast['options']) => {
      let closed: () => void;
      const dismissed = new Promise<void>((resolve) => (closed = resolve));
      const dismiss = async () => {
        toast.open = false;
        closed();
      };
      const press = () => {
        options.buttons[0].handler();
        void dismiss();
      };
      const toast: Toast = { options, open: false, press };
      return {
        dismiss,
        present: async () => {
          toasts.push(toast);
          toast.open = true;
        },
        onDidDismiss: () => dismissed,
        remove: () => undefined,
      };
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: ListStore, useValue: store },
        { provide: ToastController, useValue: { create } },
        {
          provide: AlertController,
          useValue: {
            create: async (options: { header: string; message: string }) => ({
              present: async () => void alerts.push(options),
            }),
          },
        },
      ],
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  describe('one write for the change, one for its Undo, with the old values', () => {
    it('+1 and −1', async () => {
      await start(entry(1));
      await step(1);
      expect(sent).toEqual([{ id: 1, progress: 10 }]);
      expect(toasts[0].options).toMatchObject({ header: 'Title 1', message: 'Episode 9 → 10', duration: 5000 });
      await press();
      expect(sent).toEqual([{ id: 1, progress: 9 }]);
      expect(now().progress).toBe(9);
      expect(store.saved?.entries[0].progress).toBe(9);
      expect(store.needsRefresh).toBe(false);
      sent = [];
      await step(-1);
      expect(message()).toBe('Episode 9 → 8');
      await press();
      expect(sent).toEqual([{ id: 1, progress: 9 }]);
      expect(toasts).toHaveLength(2); // Undo has no Undo of its own.
    });

    it('a status, and "Completed" chosen by hand with what AniList filled in', async () => {
      await start(entry(1));
      await choose('PAUSED');
      expect(message()).toBe('Moved to Paused');
      await press();
      // AniList fills in the dates and the rewatches by itself with a status, so the old ones go along.
      expect(sent).toEqual([{ id: 1, status: 'CURRENT', repeat: 0, startedAt: MARCH, completedAt: NONE }]);
      sent = [];
      await choose('COMPLETED');
      expect(sent).toHaveLength(1);
      expect(now()).toMatchObject({ status: 'COMPLETED', progress: 12, completedAt: TODAY });
      expect(message()).toBe('Moved to Completed');
      await press();
      const old = { status: 'CURRENT', repeat: 0, startedAt: MARCH, completedAt: NONE };
      expect(sent).toEqual([{ id: 1, progress: 9, ...old }]);
      expect(now()).toMatchObject({ progress: 9, ...old });
    });

    it('a status of a finished title, which keeps its finish date and rewatches', async () => {
      const finished = { status: 'COMPLETED' as const, progress: 12, repeat: 1, completedAt: { ...MARCH, day: 20 } };
      await start(entry(1, finished));
      await choose('REPEATING');
      expect(now()).toMatchObject({ ...finished, status: 'REPEATING' });
      await press();
      expect(sent).toHaveLength(1);
      expect(now()).toMatchObject({ ...finished, startedAt: MARCH });
    });

    it('a score', async () => {
      await start(entry(1, { score: 6 }));
      await score(8);
      expect(message()).toBe('Score 6 → 8');
      await press();
      expect(sent).toEqual([{ id: 1, scoreRaw: 60 }]);
      expect(now().score).toBe(6);
    });

    it('"Completed" on the last episode, with the score given after it', async () => {
      await start(entry(1, { progress: 11 }));
      await undo.track(
        'Title 1',
        async (saved) => {
          await list.changeProgress(1, 12, 'COMPLETED', saved);
          TestBed.tick();
          expect(toasts).toHaveLength(0); // The score question is still open.
          await list.changeScore(1, 8, saved);
        },
        { from: 11 },
      );
      expect(message()).toBe('Moved to Completed · Score 8');
      await press();
      expect(sent).toEqual([
        { id: 1, progress: 11, status: 'CURRENT', repeat: 0, startedAt: MARCH, completedAt: NONE, scoreRaw: 0 },
      ]);
      expect(now()).toMatchObject({ status: 'CURRENT', progress: 11, score: 0, completedAt: NONE });
    });

    it('"Not now" on the last episode, where AniList completes the title and the status is put back', async () => {
      stubborn = true;
      await start(entry(1, { progress: 11 }));
      await undo.track(
        'Title 1',
        async (saved) => {
          await list.changeProgress(1, 12, 'CURRENT', saved);
          await list.changeStatus(1, 'CURRENT', saved);
        },
        { from: 11 },
      );
      expect(now()).toMatchObject({ status: 'CURRENT', progress: 12, completedAt: TODAY });
      expect(message()).toBe('Episode 11 → 12');
      await press();
      expect(sent).toEqual([{ id: 1, progress: 11, completedAt: NONE }]);
    });
  });

  it('after quick taps goes back by one and leaves the dates alone', async () => {
    await start(entry(1, { status: 'PLANNING', progress: 0, startedAt: NONE as never }), entry(2));
    await Promise.all([step(1), step(1)]);
    expect(sent).toEqual([{ id: 1, progress: 2 }]);
    expect(now().startedAt).toEqual(TODAY);
    expect(toasts).toHaveLength(1);
    expect(message()).toBe('Episode 1 → 2');
    await press();
    expect(sent).toEqual([{ id: 1, progress: 1 }]);
    expect(now().startedAt).toEqual(TODAY);
    sent = [];
    await Promise.all([step(-1, 2), step(-1, 2)]);
    expect(sent).toEqual([{ id: 2, progress: 7 }]);
    await press();
    expect(sent).toEqual([{ id: 2, progress: 8 }]);
  });

  it('after quick taps that completed a rewatch puts back the last tap, the status, the finish date and the count', async () => {
    const first = { year: 2025, month: 6, day: 1 };
    await start(
      entry(1, { status: 'REPEATING', progress: 10, repeat: 1, startedAt: NONE as never, completedAt: first }),
    );
    await Promise.all([step(1), step(1)]);
    expect(sent).toEqual([{ id: 1, progress: 12 }]);
    expect(now()).toMatchObject({ status: 'COMPLETED', repeat: 2, completedAt: TODAY, startedAt: TODAY });
    await press();
    expect(sent).toEqual([{ id: 1, progress: 11, status: 'REPEATING', repeat: 1, completedAt: first }]);
    expect(now()).toMatchObject({ progress: 11, status: 'REPEATING', repeat: 1, startedAt: TODAY });
  });

  describe('−1 from the last episode', () => {
    const old = { status: 'CURRENT', repeat: 0, startedAt: MARCH, completedAt: NONE };

    it('goes back with the old status and dates', async () => {
      await start(entry(1, { progress: 12 }));
      await step(-1);
      await press();
      expect(sent).toEqual([{ id: 1, progress: 12, ...old }]);
      expect(now()).toMatchObject({ progress: 12, ...old });
    });

    it('writes them once more when AniList still answers Completed', async () => {
      stubborn = true;
      await start(entry(1, { progress: 12 }));
      await step(-1);
      await press();
      expect(sent).toEqual([
        { id: 1, progress: 12, ...old },
        { id: 1, ...old },
      ]);
      expect(now()).toMatchObject({ progress: 12, ...old });
      expect(list.progressEdits().size).toBe(0);
    });
  });

  it('never sends a date the device does not know', async () => {
    await start(entry(1, { startedAt: undefined, completedAt: undefined, progress: 11 }));
    await step(1, 1, 'COMPLETED');
    await press();
    expect(sent).toEqual([{ id: 1, progress: 11, status: 'CURRENT', repeat: 0 }]);
  });

  describe('the message', () => {
    it('does not come for a change that failed, or that sent nothing', async () => {
      await start(entry(1));
      fail = () => Response.json({}, { status: 503 });
      await step(1);
      await choose('PAUSED');
      await score(8);
      expect(list.progressEdits().get(1)?.problem).toBe(true);
      fail = () => null;
      await score(0);
      expect(toasts).toHaveLength(0);
    });

    it('closes at the next change, before that one is saved', async () => {
      await start(entry(1), entry(2));
      await step(1);
      const next = step(1, 2);
      expect(toasts[0].open).toBe(false);
      toasts[0].press(); // A late tap on it, while it fades away.
      await next;
      expect(sent).toEqual([
        { id: 1, progress: 10 },
        { id: 2, progress: 10 },
      ]);
      expect(toasts.map(({ options, open }) => [options.header, open])).toEqual([
        ['Title 1', false],
        ['Title 2', true],
      ]);
    });

    it('comes only for the last of two changes', async () => {
      await start(entry(1), entry(2));
      await Promise.all([step(1), choose('PAUSED', 2)]);
      expect(toasts.map(({ options }) => options.header)).toEqual(['Title 2']);
    });

    it('closes when an anime is added, when a refresh brings other values, and at sign-out', async () => {
      await start(entry(1));
      await step(1);
      TestBed.tick();
      const adding = list.addToList({ ...entry(5).media } as never, 'PLANNING').catch(() => undefined);
      TestBed.tick();
      expect(toasts[0].open).toBe(false);
      anilist.set(5, entry(5));
      await adding;

      await step(1);
      await list.refresh();
      TestBed.tick();
      expect(toasts[1].open).toBe(true); // The same values.
      anilist.set(1, { ...anilist.get(1)!, score: 5 });
      await list.refresh();
      TestBed.tick();
      expect(toasts[1].open).toBe(false);

      await step(1);
      TestBed.tick();
      await list.clear();
      TestBed.tick();
      expect(toasts[2].open).toBe(false);
    });
  });

  it('does not write over a change made elsewhere that a refresh brings while Undo waits', async () => {
    await start(entry(1));
    await choose('PAUSED');
    TestBed.tick();
    sent = [];
    anilist.set(1, { ...anilist.get(1)!, status: 'DROPPED' });
    const refresh = list.refresh();
    toasts[0].press();
    await refresh;
    await vi.waitFor(() => expect(alerts).toHaveLength(1));
    expect(sent).toEqual([]);
    expect(now().status).toBe('DROPPED');
    expect(list.statusEdits().get(1)).toMatchObject({ problem: true, pending: null });
  });

  it('a +1 right after Undo is counted from the episode Undo puts back', async () => {
    await start(entry(1));
    await step(1);
    TestBed.tick();
    sent = [];
    toasts[0].press();
    expect(list.shownProgress(now())).toBe(9);
    await step(1);
    expect(sent).toEqual([
      { id: 1, progress: 9 },
      { id: 1, progress: 10 },
    ]);
    expect(anilist.get(1)?.progress).toBe(10);
  });

  describe('an Undo that fails', () => {
    it('says so on the card, and is not tried again', async () => {
      await start(entry(1));
      await step(1);
      fail = () => Response.json({}, { status: 503 });
      await press();
      expect(sent).toHaveLength(1);
      expect(now().progress).toBe(10);
      expect(list.progressEdits().get(1)).toMatchObject({ problem: true, pending: null });
      expect(alerts).toEqual([]);
      expect(store.needsRefresh).toBe(true); // The answer may have been lost: the next start reads the whole list.
    });

    it.each([
      ['on another page', cardAt(0, 0)],
      ['scrolled up', cardAt(-120, -40)],
      ['scrolled down', cardAt(window.innerHeight + 10, window.innerHeight + 90)],
    ])('says so in a window too when the card is %s', async (_where, away) => {
      await start(entry(1));
      await undo.track('Title 1', (saved) => list.changeProgress(1, 10, undefined, saved), { from: 9, card: away });
      fail = () => Response.json({}, { status: 503 });
      await press();
      await vi.waitFor(() => expect(alerts).toHaveLength(1));
    });

    it('says when only a part was undone', async () => {
      stubborn = true;
      await start(entry(1, { progress: 12 }));
      await step(-1);
      fail = () => (sent.length === 2 ? Response.json({}, { status: 429, headers: { 'Retry-After': '1' } }) : null);
      await press();
      expect(sent).toHaveLength(2);
      expect(list.progressEdits().get(1)?.message).toContain('Only a part');
    });

    it('says so when AniList keeps a date it was asked to empty, after one more try', async () => {
      await start(entry(1, { progress: 11 }));
      await step(1, 1, 'COMPLETED');
      keepsDates = true;
      await press();
      expect(sent).toHaveLength(2);
      expect(now()).toMatchObject({ status: 'CURRENT', progress: 11, completedAt: TODAY });
      expect(list.progressEdits().get(1)?.message).toContain('did not take all of it back');
      await vi.waitFor(() => expect(alerts).toHaveLength(1));
    });

    it('leaves the error of another change of the title alone', async () => {
      await start(entry(1));
      fail = () => Response.json({}, { status: 503 });
      await score(8);
      fail = () => null;
      await step(1);
      await press();
      expect(list.scoreEdits().get(1)?.problem).toBe(true);
      expect(list.progressEdits().size).toBe(0);
    });

    it('with a status, says so in a window too, as its card can be in another tab', async () => {
      await start(entry(1, { progress: 11 }));
      await step(1, 1, 'COMPLETED');
      fail = () => Response.json({}, { status: 429, headers: { 'Retry-After': '1' } });
      await press();
      await vi.waitFor(() => expect(alerts).toHaveLength(1));
      expect(alerts[0]).toMatchObject({ header: 'Title 1', message: expect.stringContaining('busy') });
      expect(store.needsRefresh).toBe(false);
    });
  });

  it('runs what the page asked for only once the change is taken back', async () => {
    await start(entry(1));
    const undone = vi.fn(async () => undefined);
    await undo.track('Title 1', (saved) => list.changeStatus(1, 'COMPLETED', saved), { undone });
    expect(undone).not.toHaveBeenCalled();
    await press();
    await vi.waitFor(() => expect(undone).toHaveBeenCalledOnce());
    await undo.track('Title 1', (saved) => list.changeStatus(1, 'COMPLETED', saved), { undone });
    fail = () => Response.json({}, { status: 503 });
    await press();
    await vi.waitFor(() => expect(alerts).toHaveLength(1));
    expect(undone).toHaveBeenCalledOnce();
  });

  describe('an error of one change stays when another is saved (1amndjnv06t)', () => {
    const failing = () => Response.json({}, { status: 503 });

    it('a failed +1, after a saved status', async () => {
      await start(entry(1));
      fail = failing;
      await step(1);
      fail = () => null;
      await choose('PAUSED');
      expect(now()).toMatchObject({ status: 'PAUSED', progress: 9 });
      expect(list.progressEdits().get(1)?.problem).toBe(true);
    });

    it('a failed status, after a saved +1', async () => {
      await start(entry(1));
      fail = failing;
      await choose('PAUSED');
      fail = () => null;
      await step(1);
      expect(now()).toMatchObject({ status: 'CURRENT', progress: 10 });
      expect(list.statusEdits().get(1)?.problem).toBe(true);
    });

    it('but goes when the reply shows that the change did arrive', async () => {
      await start(entry(1));
      fail = failing;
      await step(1);
      fail = () => null;
      anilist.set(1, { ...anilist.get(1)!, progress: 10 });
      await choose('PAUSED');
      expect(list.progressEdits().size).toBe(0);
    });
  });
});
