import { TestBed } from '@angular/core/testing';

import { AuthService } from '../auth/auth.service';

import { DetailsService } from './details.service';

const answer = (id: number, description: string | null = `Summary ${id}`) =>
  Response.json({
    data: {
      Media: {
        id,
        description,
        endDate: { year: 2024, month: 3, day: 22 },
        studios: { nodes: [{ name: 'Madhouse' }] },
      },
    },
  });

describe('DetailsService (B1.2)', () => {
  let service: DetailsService;
  let token: string | null;
  const expire = vi.fn(async () => undefined);
  const sent: { query: string; variables: { id: number } }[] = [];
  /** `reply` answers each call; what was sent stays in `sent`. */
  const useReply = (reply: (id: number) => Response | Promise<Response>) =>
    service.useFetch(
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        sent.push(body);
        return reply(body.variables.id);
      }),
    );
  const known = (id: number) => service.known().get(id);

  beforeEach(() => {
    token = 'tok';
    sent.length = 0;
    expire.mockClear();
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { accessToken: () => token, expire } }],
    });
    service = TestBed.inject(DetailsService);
    for (const id of [1, 2, 154587]) service.watch(id);
  });

  it('asks AniList once for each anime, also when two opens come together', async () => {
    useReply((id) => answer(id));
    await Promise.all([service.load(1), service.load(1)]);
    await service.load(1);
    await service.load(2);
    expect(sent.map(({ variables }) => variables)).toEqual([{ id: 1 }, { id: 2 }]);
    expect(known(1)).toEqual({
      state: 'done',
      details: { summary: 'Summary 1', studios: ['Madhouse'], endDate: { year: 2024, month: 3, day: 22 } },
    });
  });

  it('asks for the anime by its own id, and for nothing that the list has', async () => {
    useReply((id) => answer(id));
    await service.load(154587);
    expect(sent[0].query).toContain('Media(id: $id, type: ANIME)');
    for (const field of ['relations', 'genres', 'tags', 'coverImage']) expect(sent[0].query).not.toContain(field);
  });

  it('says that a call failed, and sends it again only when asked', async () => {
    useReply(() => Promise.reject(new TypeError('Failed to fetch')));
    await service.load(1);
    expect(known(1)).toMatchObject({ state: 'error', message: expect.stringContaining('Check your connection') });
    expect(sent).toHaveLength(1);
    useReply((id) => answer(id));
    await service.load(1);
    expect(known(1)).toMatchObject({ state: 'done' });
    expect(sent).toHaveLength(2);
  });

  it('says how long it waits for AniList, and that AniList is busy', async () => {
    useReply(() => new Response('{}', { status: 429, headers: { 'Retry-After': '5' } }));
    await service.load(1);
    expect(known(1)).toEqual({ state: 'error', message: 'AniList is busy. Try again in a minute.' });
    useReply((id) => answer(id));
    vi.useFakeTimers();
    try {
      const loading = service.load(2);
      await vi.advanceTimersByTimeAsync(0);
      expect(known(2)).toEqual({ state: 'loading', message: 'AniList is busy. Waiting 5 s…' });
      await vi.advanceTimersByTimeAsync(5000);
      await loading;
    } finally {
      vi.useRealTimers();
    }
    expect(known(2)).toMatchObject({ state: 'done' });
  });

  it('does not send the read of a page that was closed while it waited, and asks for it when the page opens again', async () => {
    useReply(() => new Response('{}', { status: 429, headers: { 'Retry-After': '5' } }));
    await service.load(1);
    sent.length = 0;
    useReply((id) => answer(id));
    vi.useFakeTimers();
    try {
      const closed = service.watch(7);
      const stillLeaving = service.watch(8);
      const loading = [service.load(7), service.load(8)];
      await vi.advanceTimersByTimeAsync(0);
      expect(known(8)).toEqual({ state: 'loading', message: 'AniList is busy. Waiting 5 s…' });
      closed();
      service.watch(8);
      stillLeaving();
      await vi.advanceTimersByTimeAsync(5000);
      await Promise.all(loading);
      expect(sent.map(({ variables }) => variables)).toEqual([{ id: 8 }]);
      expect(known(7)).toBeUndefined();
      service.watch(7);
      await service.load(7);
      expect(known(7)).toMatchObject({ state: 'done' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not send a waiting read after the session has ended', async () => {
    useReply(() => new Response('{}', { status: 429, headers: { 'Retry-After': '5' } }));
    await service.load(1);
    sent.length = 0;
    vi.useFakeTimers();
    try {
      const loading = service.load(2);
      await vi.advanceTimersByTimeAsync(0);
      token = null;
      await vi.advanceTimersByTimeAsync(5000);
      await loading;
    } finally {
      vi.useRealTimers();
    }
    expect(sent).toEqual([]);
    expect(expire).not.toHaveBeenCalled();
  });

  it('keeps the answer of a call that was already sent when its page closed', async () => {
    let arrive = (_: Response) => undefined as void;
    useReply(() => new Promise<Response>((resolve) => (arrive = resolve)));
    const closed = service.watch(7);
    const loading = service.load(7);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    closed();
    arrive(answer(7));
    await loading;
    expect(known(7)).toMatchObject({ state: 'done' });
  });

  it('takes no answer for another anime, and an anime without a summary is no error', async () => {
    useReply(() => answer(9));
    await service.load(1);
    expect(known(1)).toMatchObject({ state: 'error' });
    useReply((id) => answer(id, null));
    await service.load(2);
    expect(known(2)).toMatchObject({ state: 'done', details: { summary: '' } });
  });

  it('starts with nothing after another sign-in, also when the old answer comes late', async () => {
    let arrive = (_: Response) => undefined as void;
    useReply(() => new Promise<Response>((resolve) => (arrive = resolve)));
    const old = service.load(1);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    token = 'other';
    const newer = service.load(2);
    arrive(answer(1));
    await old;
    expect(known(1)).toBeUndefined();
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    arrive(answer(2));
    await newer;
    expect([...service.known().keys()]).toEqual([2]);
  });

  it('ends the session when AniList refuses the sign-in, and sends nothing without one', async () => {
    useReply(() => new Response('{}', { status: 401 }));
    await service.load(1);
    expect(expire).toHaveBeenCalledOnce();
    token = null;
    await service.load(1);
    expect(sent).toHaveLength(1);
  });
});
