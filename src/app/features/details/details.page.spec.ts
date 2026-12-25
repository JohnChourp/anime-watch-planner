import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { Browser } from '@capacitor/browser';
import { AlertController, ModalController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import { DEMO_VIEWER } from '../../core/demo/demo-session';
import { DetailsService, type DetailsState } from '../../core/details/details.service';
import type { ListEntry } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { ContentMarksService } from '../../core/next/content-marks.service';

import { DetailsPage } from './details.page';

vi.mock('@capacitor/browser', () => ({ Browser: { open: vi.fn(async () => undefined) } }));

const date = (year: number, month: number, day: number) => ({ year, month, day });
const entry = (id: number, media: object = {}, values: object = {}): ListEntry =>
  ({
    id: id * 100,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    repeat: 0,
    updatedAt: 0,
    media: {
      id,
      title: { romaji: 'Sousou no Frieren', english: 'Frieren' },
      cover: null,
      format: 'TV',
      episodes: 28,
      status: 'FINISHED',
      season: 'FALL',
      seasonYear: 2023,
      nextEpisode: null,
      startDate: date(2023, 10, 6),
      genres: ['Adventure', 'Drama'],
      averageScore: 91,
      duration: 24,
      relations: [],
      ...media,
    },
    ...values,
  }) as ListEntry;

const done = (summary = 'An elf.', studios = ['Madhouse']): DetailsState => ({
  state: 'done',
  details: { summary, studios, endDate: date(2024, 3, 22) },
});

describe('DetailsPage (B1.2)', () => {
  function setUp(entries: ListEntry[] | null, { state, viewer = 7 }: { state?: DetailsState; viewer?: number } = {}) {
    const list = {
      entries: signal(entries),
      now: signal(0),
      fetchedAt: signal(null),
      progressEdits: signal(new Map()),
      statusEdits: signal(new Map()),
      scoreEdits: signal(new Map()),
      shownProgress: (e: ListEntry) => e.progress,
      shownScore: (e: ListEntry) => e.score,
      canSelectStatus: () => true,
    };
    const known = signal(new Map(state ? [[1, state]] : []));
    const closed = vi.fn();
    const details = { known, load: vi.fn(async () => undefined), watch: vi.fn(() => closed) };
    const message = signal<string | null>(null);
    const marks = signal<Map<number, string> | null>(null);
    TestBed.configureTestingModule({
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '1' }) } } },
        { provide: ListService, useValue: list },
        { provide: DetailsService, useValue: details },
        { provide: ContentMarksService, useValue: { marks } },
        { provide: AuthService, useValue: { viewer: signal({ id: viewer, name: 'me' }), message } },
        { provide: AlertController, useValue: {} },
        { provide: ModalController, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(DetailsPage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const texts = (selector: string) => {
      fixture.detectChanges();
      return [...element.querySelectorAll(selector)].map((e) => e.textContent?.replace(/\s+/g, ' ').trim());
    };
    const facts = () => Object.fromEntries(texts('dt').map((name, i) => [name, texts('dd')[i]]));
    const button = (name: string) =>
      [...element.querySelectorAll<HTMLElement>('button, ion-button')].find((b) => b.textContent?.trim() === name);
    return { fixture, list, details, closed, message, known, marks, texts, facts, button };
  }

  it('shows at once what the phone has, and the rest when AniList answers', () => {
    const { details, known, texts, facts } = setUp([entry(1)], { state: { state: 'loading', message: 'Loading…' } });
    expect(details.load).toHaveBeenCalledExactlyOnceWith(1);
    expect(texts('h1')).toEqual(['Frieren']);
    expect(texts('header p')).toEqual(['Sousou no Frieren', 'TV · 28 episodes · 24 min', 'Fall 2023 · Finished']);
    expect(texts('.summary')).toEqual(['Loading…']);
    const before = facts();
    expect(before).toEqual({
      Genres: 'Adventure, Drama',
      Studio: '…',
      'Air date': '6 Oct 2023',
      'AniList average': '91%',
    });
    known.set(new Map([[1, done()]]));
    expect(texts('.summary')).toEqual(['An elf.']);
    expect(facts()).toEqual({ ...before, Studio: 'Madhouse', 'Air date': '6 Oct 2023 – 22 Mar 2024' });
  });

  it('keeps the rest of the page when the call failed, and asks again only on Try again', () => {
    const { list, details, texts, facts, button } = setUp([entry(1)], {
      state: { state: 'error', message: 'Check your connection.' },
    });
    expect(texts('.summary .hint')).toEqual(['Check your connection.']);
    expect(facts()['Studio']).toBe('Not loaded');
    // A +1 changes the entry: that must not send the failed call again.
    list.entries.set([entry(1, {}, { progress: 1 })]);
    expect(texts('h1')).toEqual(['Frieren']);
    expect(details.load).toHaveBeenCalledTimes(1);
    button('Try again')!.click();
    expect(details.load).toHaveBeenCalledTimes(2);
  });

  it('says a title once when only its capitals differ, and an end without a start as an end', () => {
    const old = entry(1, { title: { romaji: 'NARUTO', english: 'Naruto' }, startDate: null, seasonYear: 2002 });
    const { texts, facts } = setUp([old], { state: done() });
    expect(texts('h1')).toEqual(['Naruto']);
    expect(texts('header p')[0]).toBe('TV · 28 episodes · 24 min');
    expect(facts()['Air date']).toBe('until 22 Mar 2024');
  });

  it('tells the service when it closes', () => {
    const { fixture, details, closed } = setUp([entry(1)]);
    expect(details.watch).toHaveBeenCalledExactlyOnceWith(1);
    expect(closed).not.toHaveBeenCalled();
    fixture.destroy();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('leaves out what AniList does not know', () => {
    const bare = entry(1, {
      title: { romaji: null, english: null },
      format: null,
      episodes: null,
      status: null,
      season: null,
      seasonYear: null,
      startDate: null,
      genres: undefined,
      averageScore: null,
      duration: null,
    });
    const state: DetailsState = { state: 'done', details: { summary: '', studios: [], endDate: null } };
    const { texts, facts } = setUp([bare], { state });
    expect(texts('h1')).toEqual(['Anime #1']);
    expect(texts('header p')).toEqual([]);
    expect(texts('.summary')).toEqual(['AniList has no summary for this anime.']);
    expect(facts()).toEqual({ Studio: 'Not known' });
  });

  it('says a movie in one date and its length', () => {
    const movie = entry(1, { format: 'MOVIE', episodes: 1, duration: 108, startDate: date(2024, 3, 22), season: null });
    const { texts, facts } = setUp([movie], { state: done() });
    expect(texts('header p').slice(1)).toEqual(['Movie · 108 min', '2023 · Finished']);
    expect(facts()['Air date']).toBe('22 Mar 2024');
  });

  it('gives its place in the franchise and its role, where the mark of the user beats AniList', () => {
    const link = (type: string, id: number) => ({
      type,
      media: { ...entry(id).media, title: { romaji: `Part ${id}`, english: null }, startDate: date(2020 + id, 1, 1) },
    });
    const { marks, facts } = setUp([entry(2, { relations: [link('SUMMARY', 1)] }), entry(1)]);
    expect(facts()['Franchise']).toBe('#2 of 2 · Recap');
    marks.set(new Map([[1, 'side']]));
    expect(facts()['Franchise']).toBe('#2 of 2');
  });

  it('shows the dates of the user when the phone has them', () => {
    const { list, texts } = setUp([entry(1)]);
    expect(texts('.dates')).toEqual([]);
    list.entries.set([entry(1, {}, { startedAt: date(2026, 3, 1), completedAt: date(2026, 4, 5) })]);
    expect(texts('.dates')).toEqual(['Started 1 Mar 2026 · Finished 5 Apr 2026']);
  });

  it('opens the anime on AniList, but not from the demo, whose anime AniList does not have', () => {
    const real = setUp([entry(1)]);
    real.button('Open in AniList')!.click();
    expect(Browser.open).toHaveBeenCalledExactlyOnceWith({ url: 'https://anilist.co/anime/1' });
    TestBed.resetTestingModule();
    expect(setUp([entry(1)], { viewer: DEMO_VIEWER.id }).button('Open in AniList')).toBeUndefined();
  });

  it('asks AniList for nothing when the anime is not in the list, and says why it is not there', () => {
    const { list, details, message, texts } = setUp(null);
    expect(texts('ion-content')).toEqual(['Your list is not on this device yet.']);
    message.set('Your AniList session has ended. Please sign in again.');
    expect(texts('ion-content')).toEqual(['Your AniList session has ended. Please sign in again.']);
    list.entries.set([entry(2)]);
    expect(texts('ion-content')).toEqual(['This anime is not in your list now.']);
    expect(details.load).not.toHaveBeenCalled();
    list.entries.set([entry(1)]);
    expect(texts('h1')).toEqual(['Frieren']);
    expect(details.load).toHaveBeenCalledTimes(1);
  });
});
