import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ModalController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import type { ListEntry, ListStatus } from '../../core/list/anilist-list';
import type { ListFilter, SortOrder } from '../../core/list/list-order';
import { ListViewService } from '../../core/list/list-view.service';
import { ListService } from '../../core/list/list.service';
import { ContentMarksService } from '../../core/next/content-marks.service';
import { rel, testEntry } from '../../core/next/test-entries';

import { HomePage } from './home.page';
import { SortSheetComponent } from './sort-sheet.component';

/** The disk of this test: the saved orders, and whether a save fails. */
let disk: Map<string, string>;
let diskFull = false;
vi.mock('@capacitor/filesystem', () => ({
  Directory: { LibraryNoCloud: 'LIBRARY_NO_CLOUD' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readdir: async () => ({ files: [...disk.keys()].map((name) => ({ name })) }),
    readFile: async ({ path }: { path: string }) => ({ data: disk.get(path) }),
    writeFile: async ({ path, data }: { path: string; data: string }) => {
      if (diskFull) throw new Error('No space left.');
      disk.set(path, data);
    },
    rename: async ({ from, to }: { from: string; to: string }) => {
      disk.set(to, disk.get(from) as string);
      disk.delete(from);
    },
  },
}));

const settle = () => new Promise((resolve) => setTimeout(resolve));

/** A franchise of two, a movie, and a show that airs now with no score. */
const planned = (): ListEntry[] => [
  testEntry({ id: 1, updatedAt: 10, score: 7, year: 2020, genres: ['Drama'], relations: [rel(2, 'SEQUEL', 2021)] }),
  testEntry({ id: 2, updatedAt: 40, score: 9, year: 2021, genres: ['Drama'], relations: [rel(1, 'PREQUEL')] }),
  testEntry({ id: 3, updatedAt: 30, score: 8, year: 2024, format: 'MOVIE', genres: ['Comedy'] }),
  testEntry({ id: 4, updatedAt: 20, year: 2026, mediaStatus: 'RELEASING', genres: ['Comedy'] }),
];

async function setUp(order?: SortOrder, entries = planned()) {
  disk = new Map();
  diskFull = false;
  if (order) disk.set('list-order-7.json', JSON.stringify({ version: 1, orders: { PLANNING: order } }));
  const list = {
    entries: signal<ListEntry[] | null>(entries),
    userId: signal<number | null>(7),
    ownerName: signal(null),
    fetchedAt: signal(1),
    checkedAt: signal(1),
    refreshing: signal(false),
    statusEdits: signal(new Map()),
    progressEdits: signal(new Map()),
    scoreEdits: signal(new Map()),
    shownProgress: (entry: ListEntry) => entry.progress,
    shownScore: (entry: ListEntry) => entry.score,
    canSelectStatus: () => true,
    unsavedMediaIds: signal(new Set()),
    message: signal<string | null>(null),
    now: signal(1),
    refresh: vi.fn(async (): Promise<void> => undefined),
  };
  const auth = { status: signal('signedIn'), viewer: signal({ id: 7, name: 'me' }), message: signal(null) };
  const dismissed: (() => void)[] = [];
  const modal = {
    present: async () => undefined,
    onDidDismiss: () => new Promise<void>((resolve) => dismissed.push(resolve)),
  };
  const modals = { create: vi.fn(async (_options: object) => modal), dismiss: vi.fn(async () => true) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter(['home', 'next'].map((path) => ({ path, children: [] }))),
      { provide: ModalController, useValue: modals },
    ],
  });
  TestBed.overrideProvider(ListService, { useValue: list });
  TestBed.overrideProvider(AuthService, { useValue: auth });
  TestBed.overrideProvider(ContentMarksService, { useValue: { marks: signal(new Map()) } });
  const fixture = TestBed.createComponent(HomePage);
  const view = TestBed.inject(ListViewService);
  const page = fixture.componentInstance as unknown as {
    chooseTab(status: ListStatus): void;
    toggle(id: number): void;
    onSearch(value: string): void;
    refresh(event: object): Promise<void>;
    openSort(): Promise<void>;
    ionViewWillLeave(): void;
    ionViewDidEnter(): void;
  };
  const element = fixture.nativeElement as HTMLElement;
  const texts = (selector: string) =>
    [...element.querySelectorAll(selector)].map((node) => node.textContent?.trim().replace(/\s+/g, ' '));
  const show = (action: () => void = () => undefined) => {
    action();
    fixture.detectChanges();
  };
  /** To another page and back, as Ionic and the router tell it: after a swipe on iOS, Ionic comes first. */
  const leaveAndComeBack = async ({ swipe = false } = {}) => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/next');
    page.ionViewWillLeave();
    if (swipe) page.ionViewDidEnter();
    await router.navigateByUrl('/home');
    show();
    if (!swipe) page.ionViewDidEnter();
  };
  show(() => page.chooseTab('PLANNING'));
  await settle();
  show();
  return {
    leaveAndComeBack,
    page,
    view,
    list,
    modals,
    dismissed,
    element,
    texts,
    show,
    titles: () => texts('app-anime-card .title'),
    /** AniList's answer to a write, or a refresh: some entries change. */
    answer: (id: number, change: Partial<ListEntry>) =>
      show(() => list.entries.update((all) => all!.map((e) => (e.media.id === id ? { ...e, ...change } : e)))),
    filter: (change: Partial<ListFilter>) => show(() => view.setFilter('PLANNING', change)),
    offers: () => !element.querySelector('.arranged button')?.classList.contains('away'),
    sortAgain: () => show(() => element.querySelector<HTMLButtonElement>('.arranged button')!.click()),
  };
}

describe('HomePage orders (B1.3)', () => {
  it('starts by title, with the franchises as groups and no value on the cards', async () => {
    const { titles, texts, offers } = await setUp();
    expect(titles()).toEqual(['Anime 1', 'Anime 2', 'Anime 3', 'Anime 4']);
    expect(texts('.franchise h3')).toEqual(['Anime 1']);
    expect(texts('.sorted')).toEqual([]);
    expect(texts('.arranged span')).toEqual(['By title']);
    expect(offers()).toBe(false);
  });

  it('shows no card before the saved order is read, so they never jump', async () => {
    const { show, view, element, texts } = await setUp('score');
    expect(texts('.arranged span')).toEqual(['By your score']);
    await view.file.forget(); // As before the file is read.
    show();
    expect(element.querySelector('app-anime-card')).toBeNull();
    expect(element.querySelector('.arrange, .backlog')).toBeNull(); // Nor "By title", nor the time left, for a moment.
  });

  it('breaks the franchises into cards in the other orders, each with its place and its value', async () => {
    const { titles, texts } = await setUp('changed');
    expect(titles()).toEqual(['Anime 2', 'Anime 3', 'Anime 4', 'Anime 1']);
    expect(texts('.franchise')).toEqual([]);
    expect(texts('.order')).toEqual(['#2 of 2', '#1 of 2']);
    expect(texts('.sorted').every((label) => label?.startsWith('Last change: '))).toBe(true);
    expect(texts('.left')).toEqual([]);
  });

  it('puts what has no value last', async () => {
    const { titles, texts } = await setUp('score');
    expect(titles()).toEqual(['Anime 2', 'Anime 3', 'Anime 1', 'Anime 4']);
    expect(texts('.sorted')).toEqual(['Your score: 9', 'Your score: 8', 'Your score: 7', 'Your score: none']);
  });

  it('keeps a card in its place after a +1, and sorts again only when asked', async () => {
    const { titles, answer, offers, sortAgain, element } = await setUp('changed');
    answer(1, { progress: 1, updatedAt: 99 });
    expect(titles()).toEqual(['Anime 2', 'Anime 3', 'Anime 4', 'Anime 1']);
    expect(offers()).toBe(true);
    sortAgain();
    expect(titles()).toEqual(['Anime 1', 'Anime 2', 'Anime 3', 'Anime 4']);
    expect(offers()).toBe(false);
    // The button is gone, so the focus stays on its line and a screen reader does not lose its place.
    expect(document.activeElement).toBe(element.querySelector('.arranged'));
  });

  it('offers no new sort when it would change nothing the user sees', async () => {
    const { answer, offers, filter } = await setUp('changed');
    answer(2, { progress: 1, updatedAt: 99 }); // First already.
    expect(offers()).toBe(false);
    answer(4, { updatedAt: 35 }); // Over the movie, which the filter hides.
    expect(offers()).toBe(true);
    filter({ formats: ['TV'] });
    expect(offers()).toBe(false);
  });

  it('puts an anime that joins the tab at the end, and lets one that leaves go at once', async () => {
    const { list, show, titles, answer } = await setUp('changed');
    show(() => list.entries.update((all) => [...all!, testEntry({ id: 5, updatedAt: 100 })]));
    expect(titles()).toEqual(['Anime 2', 'Anime 3', 'Anime 4', 'Anime 1', 'Anime 5']);
    answer(3, { status: 'CURRENT' });
    expect(titles()).toEqual(['Anime 2', 'Anime 4', 'Anime 1', 'Anime 5']);
    answer(3, { status: 'PLANNING' }); // Back in its old place (B1.6 needs it).
    expect(titles()).toEqual(['Anime 2', 'Anime 3', 'Anime 4', 'Anime 1', 'Anime 5']);
  });

  it('sorts again when the user changes tab, comes back to the page or the app, or clears the search', async () => {
    const { page, view, show, titles, answer, leaveAndComeBack } = await setUp('changed');
    const first = () => titles()[0];
    answer(1, { updatedAt: 101 });
    show(() => page.chooseTab('CURRENT'));
    show(() => page.chooseTab('PLANNING'));
    expect(first()).toBe('Anime 1');
    answer(4, { updatedAt: 102 });
    await leaveAndComeBack();
    expect(first()).toBe('Anime 4');
    answer(2, { updatedAt: 102 });
    answer(3, { updatedAt: 103 });
    await leaveAndComeBack({ swipe: true });
    expect(first()).toBe('Anime 3');
    answer(4, { updatedAt: 104 });
    show(() => view.comeBack());
    expect(first()).toBe('Anime 4');
    answer(2, { updatedAt: 105 });
    show(() => page.onSearch('anime'));
    show(() => page.onSearch(''));
    expect(first()).toBe('Anime 2');
  });

  it('moves no card for what AniList answers after the return', async () => {
    const { view, show, titles, answer, offers } = await setUp('changed');
    show(() => view.comeBack());
    answer(1, { updatedAt: 99 });
    expect(titles()[0]).toBe('Anime 2');
    expect(offers()).toBe(true);
  });

  it('moves nothing on the return while a card is open, and offers the sort', async () => {
    const { page, view, show, titles, answer, offers, leaveAndComeBack } = await setUp('changed');
    show(() => page.toggle(100));
    answer(1, { progress: 1, updatedAt: 99 });
    show(() => view.comeBack());
    await leaveAndComeBack();
    expect(titles()[0]).toBe('Anime 2');
    expect(offers()).toBe(true);
  });

  it('sorts again after a pull to refresh, once, and offers nothing meanwhile', async () => {
    const { page, list, show, titles, answer, offers } = await setUp('changed');
    list.refresh.mockImplementation(async () => {
      answer(1, { updatedAt: 99 });
      expect(titles()[0]).toBe('Anime 2');
      expect(offers()).toBe(false);
    });
    await page.refresh({ target: { complete: async () => undefined } });
    show();
    expect(titles()[0]).toBe('Anime 1');
  });

  it('moves nothing after a pull to refresh when a card is open or was touched meanwhile, and offers the sort', async () => {
    const { page, list, show, titles, answer, offers, element } = await setUp('changed');
    const pull = async () => {
      await page.refresh({ target: { complete: async () => undefined } });
      show();
    };
    show(() => page.toggle(300));
    list.refresh.mockImplementationOnce(async () => answer(1, { updatedAt: 99 }));
    await pull();
    expect(titles()[0]).toBe('Anime 2');
    expect(offers()).toBe(true);
    show(() => page.toggle(300));
    list.refresh.mockImplementationOnce(async () => {
      element.querySelector('app-anime-card .step')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      answer(4, { updatedAt: 100 });
    });
    await pull();
    expect(titles()[0]).toBe('Anime 2');
    expect(offers()).toBe(true);
    await pull(); // The next pull, with nothing touched.
    expect(titles().slice(0, 2)).toEqual(['Anime 4', 'Anime 1']);
  });

  it('keeps title order live: a new anime goes into its group at once', async () => {
    const { list, show, titles, offers } = await setUp();
    show(() =>
      list.entries.update((all) => [...all!, testEntry({ id: 0, relations: [rel(1, 'SEQUEL')], year: 2019 })]),
    );
    expect(titles()).toEqual(['Anime 0', 'Anime 1', 'Anime 2', 'Anime 3', 'Anime 4']);
    expect(offers()).toBe(false);
  });
});

describe('HomePage filters (B1.3)', () => {
  it('says how many show and clears; the tab counts stay whole and the time left follows the cards', async () => {
    const { titles, texts, filter, element, show } = await setUp();
    const backlog = texts('.backlog p')[0];
    filter({ formats: ['TV'], genre: 'Drama' });
    expect(titles()).toEqual(['Anime 1', 'Anime 2']);
    expect(texts('.filtered p')).toEqual(['2 of 4 · TV, Drama']);
    expect(texts('ion-segment-button .count')).toContain('4');
    expect(backlog).toBe('48 episodes left · about 19 h');
    expect(texts('.backlog p')[0]).toBe('24 episodes left · about 10 h');
    show(() => element.querySelector<HTMLButtonElement>('.filtered button')!.click());
    expect(titles().length).toBe(4);
    expect(element.querySelector('.filtered')).toBeNull();
  });

  it('hides "Not in your list" while a filter is on', async () => {
    const entries = planned().filter(({ media }) => media.id !== 2);
    const { texts, filter } = await setUp('title', entries);
    expect(texts('.missing')).toEqual(['Not in your list: Anime 2 (TV)']);
    filter({ formats: ['TV'] });
    expect(texts('.missing')).toEqual([]);
  });

  it('says when nothing matches, not that the tab is empty', async () => {
    const { texts, filter, page, show } = await setUp();
    filter({ formats: ['MOVIE'], airing: true });
    expect(texts('.cards .empty')).toEqual(['Nothing in Planning matches these filters.']);
    show(() => page.chooseTab('DROPPED')); // Each tab has its own filters.
    expect(texts('.cards .empty')).toEqual(['No anime in Dropped.']);
  });

  it('always shows the open card, also in a tab whose filter it does not match', async () => {
    const { page, view, titles, filter, answer, show } = await setUp();
    show(() => page.toggle(300));
    filter({ formats: ['TV'] });
    expect(titles()).toEqual(['Anime 1', 'Anime 2', 'Anime 3', 'Anime 4']);
    show(() => view.setFilter('CURRENT', { formats: ['TV'] }));
    answer(3, { status: 'CURRENT' }); // The tab follows the open card.
    expect(titles()).toEqual(['Anime 3']);
    show(() => page.toggle(300));
    expect(titles()).toEqual([]);
  });

  it('does not touch the search', async () => {
    const { page, titles, texts, filter, show } = await setUp('changed');
    filter({ formats: ['MOVIE'] });
    show(() => page.onSearch('anime'));
    expect(titles()).toEqual(['Anime 1', 'Anime 2', 'Anime 3', 'Anime 4']);
    expect(texts('.sorted')).toEqual([]);
  });

  it('opens one sheet for two quick taps, for the tab shown', async () => {
    const { page, modals, dismissed } = await setUp();
    const first = page.openSort();
    await page.openSort();
    await settle();
    expect(modals.create).toHaveBeenCalledOnce();
    expect(modals.create).toHaveBeenCalledWith(
      expect.objectContaining({ component: SortSheetComponent, componentProps: { tab: 'PLANNING', openCard: null } }),
    );
    dismissed[0]();
    await first;
    void page.openSort();
    await settle();
    expect(modals.create).toHaveBeenCalledTimes(2);
  });
});

describe('SortSheetComponent (B1.3)', () => {
  async function openSheet(tab: ListStatus = 'PLANNING', openCard: number | null = null) {
    const { view, modals } = await setUp();
    const fixture = TestBed.createComponent(SortSheetComponent);
    fixture.componentInstance.tab = tab;
    fixture.componentInstance.openCard = openCard;
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const buttons = () => [...element.querySelectorAll('button')];
    const tap = async (name: string) => {
      buttons()
        .find((button) => button.textContent?.trim() === name)!
        .click();
      await settle();
      fixture.detectChanges();
    };
    const on = () =>
      buttons().flatMap((b) =>
        b.ariaPressed === 'true' || b.getAttribute('aria-pressed') === 'true' ? [b.textContent?.trim()] : [],
      );
    return { view, modals, fixture, element, buttons, tap, on };
  }

  it('saves the order at once, and says so when it cannot', async () => {
    const { view, tap, on, element } = await openSheet();
    expect(on()).toEqual(['Title']);
    await tap('Your score');
    expect(on()).toEqual(['Your score']);
    expect(view.orders()).toEqual({ PLANNING: 'score' });
    expect(JSON.parse(disk.get('list-order-7.json')!)).toEqual({ version: 1, orders: { PLANNING: 'score' } });
    diskFull = true;
    await tap('Air date');
    expect(on()).toEqual(['Your score']);
    expect(element.querySelector('[role=alert]')?.textContent).toContain('Could not save');
  });

  it('offers what the tab has, counts what will show, and clears', async () => {
    const { view, modals, tap, on, element, buttons, fixture } = await openSheet();
    expect([...element.querySelectorAll('.chips button')].map((b) => b.textContent?.trim())).toEqual([
      'TV',
      'Movie',
      'Airing now',
    ]);
    expect([...element.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Any', 'Comedy', 'Drama']);
    await tap('TV');
    await tap('Movie');
    const genre = element.querySelector('select')!;
    genre.value = 'Comedy';
    genre.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(view.filterOf('PLANNING')).toEqual({ formats: ['TV', 'MOVIE'], airing: false, genre: 'Comedy' });
    expect(buttons().at(-1)?.textContent?.trim()).toBe('Show 2 anime');
    await tap('TV');
    await tap('Airing now');
    expect(on()).toEqual(['Title', 'Movie', 'Airing now']);
    expect(buttons().at(-1)?.textContent?.trim()).toBe('Show 0 anime');
    await tap('Clear filters');
    expect(genre.value).toBe('');
    expect(on()).toEqual(['Title']);
    await tap('Done');
    expect(modals.dismiss).toHaveBeenCalledOnce();
  });

  it('counts the open card too, as the list keeps showing it', async () => {
    const { tap, buttons } = await openSheet('PLANNING', 100);
    await tap('Movie');
    expect(buttons().at(-1)?.textContent?.trim()).toBe('Show 2 anime');
  });

  it('shows no filter group where there is nothing to choose', async () => {
    const { element } = await openSheet('DROPPED');
    expect([...element.querySelectorAll('legend')].map((legend) => legend.textContent)).toEqual(['Sort by']);
  });
});
