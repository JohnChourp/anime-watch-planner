import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, RouterLink } from '@angular/router';
import { Browser } from '@capacitor/browser';
import { AlertController, ModalController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import { ListService } from '../../core/list/list.service';
import { ContentMarksService } from '../../core/next/content-marks.service';
import { rel, testEntry } from '../../core/next/test-entries';

import { ANILIST_CREDIT, HomePage, PRIVACY_URL, updatedLabel } from './home.page';

// A native plugin is a proxy, so it cannot be spied on.
vi.mock('@capacitor/browser', () => ({ Browser: { open: vi.fn(async () => undefined) } }));

/** The user's content marks (task 5.9) the List page reads; empty unless a test sets some. */
const marks = signal<ReadonlyMap<number, string> | null>(new Map());

describe('HomePage', () => {
  let component: HomePage;
  let fixture: ComponentFixture<HomePage>;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [{ provide: ModalController, useValue: {} }] });
    TestBed.overrideProvider(ContentMarksService, { useValue: { marks } });
    fixture = TestBed.createComponent(HomePage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

describe('HomePage list summary', () => {
  it('says when the list was last checked, not when it was last fetched in full', () => {
    const noon = new Date(2026, 10, 25, 12).getTime();
    const list = {
      entries: signal([1, 2, 3].map((id) => ({ id, media: { id, title: { english: null, romaji: 'Test' } } }))),
      fetchedAt: signal(noon - 10 * 86_400_000),
      checkedAt: signal(noon - 60_000),
      userId: signal(null),
      refreshing: signal(false),
      statusEdits: signal(new Map()),
      progressEdits: signal(new Map()),
      scoreEdits: signal(new Map()),
      shownProgress: () => 0,
      unsavedMediaIds: signal(new Set()),
      message: signal<string | null>(null),
      now: signal(noon),
      refresh: async () => undefined,
    };
    const auth = { status: signal('signedIn'), viewer: signal({ id: 7, name: 'me' }), message: signal(null) };
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ModalController, useValue: {} }] });
    TestBed.overrideProvider(ListService, { useValue: list });
    TestBed.overrideProvider(AuthService, { useValue: auth });
    TestBed.overrideProvider(ContentMarksService, { useValue: { marks } });
    const fixture = TestBed.createComponent(HomePage);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.summary')?.textContent).toContain(
      '3 anime · updated today',
    );
  });
});

describe('HomePage privacy policy (6.1) and AniList credit (6.3)', () => {
  for (const status of ['signedOut', 'signedIn']) {
    it(`links to the policy, outside the app, and credits AniList once, when ${status}`, () => {
      const auth = {
        status: signal(status),
        viewer: signal(null),
        message: signal(null),
        sessionId: signal(undefined),
        accessToken: () => null,
        loadViewer: async () => undefined,
      };
      TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ModalController, useValue: {} }] });
      TestBed.overrideProvider(AuthService, { useValue: auth });
      TestBed.overrideProvider(ContentMarksService, { useValue: { marks } });
      const fixture = TestBed.createComponent(HomePage);
      fixture.detectChanges();
      const links = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a.privacy');
      expect(links.length).toBe(1);
      expect(links[0].textContent?.trim()).toBe('Privacy policy');
      expect(links[0].href).toBe(PRIVACY_URL);
      expect(links[0].target).toBe('_blank');
      // In the browser view, so an app that claims github.com links does not take it.
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      links[0].dispatchEvent(click);
      expect(Browser.open).toHaveBeenCalledWith({ url: PRIVACY_URL });
      expect(click.defaultPrevented).toBe(true);
      const credits = (fixture.nativeElement as HTMLElement).querySelectorAll('.credit');
      expect([...credits].map((p) => p.textContent)).toEqual([ANILIST_CREDIT]);
    });
  }
});

describe('HomePage sign out (G4)', () => {
  function setUp(role: string) {
    const auth = {
      status: signal('signedIn'),
      viewer: signal({ id: 7, name: 'me' }),
      message: signal(null),
      signOut: vi.fn(async () => undefined),
    };
    const alert = { present: vi.fn(async () => undefined), onDidDismiss: vi.fn(async () => ({ role })) };
    const alerts = { create: vi.fn(async () => alert) };
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ModalController, useValue: {} }] });
    TestBed.overrideProvider(AuthService, { useValue: auth });
    TestBed.overrideProvider(ContentMarksService, { useValue: { marks } });
    TestBed.overrideProvider(AlertController, { useValue: alerts });
    const fixture = TestBed.createComponent(HomePage);
    const signOut = () => (fixture.componentInstance as unknown as { signOut(): Promise<void> }).signOut();
    return { auth, alerts, signOut };
  }

  it('asks first, and signs out only on "Sign out"', async () => {
    const { auth, alerts, signOut } = setUp('confirm');
    await signOut();
    expect(alerts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        header: 'Sign out?',
        message: expect.stringContaining(
          'Your deferrals, marks, rules, feedback and the order of your tabs stay on this device.',
        ),
        backdropDismiss: false,
      }),
    );
    expect(auth.signOut).toHaveBeenCalledOnce();
  });

  it('keeps the user signed in on "Cancel", and asks once for two quick taps', async () => {
    const { auth, alerts, signOut } = setUp('cancel');
    await Promise.all([signOut(), signOut()]);
    expect(alerts.create).toHaveBeenCalledOnce();
    expect(auth.signOut).not.toHaveBeenCalled();
  });
});

describe('HomePage names (G4)', () => {
  const media = (id: number, english: string | null, romaji: string, relations: unknown[] = []) => ({
    id,
    title: { english, romaji },
    format: 'TV',
    status: 'FINISHED',
    startDate: { year: 2020 + id, month: 1, day: 1 },
    relations,
  });
  const link = (type: string, id: number, english: string | null, romaji: string) => ({
    type,
    media: { id, title: { english, romaji }, format: 'TV', status: 'FINISHED', episodes: 12, startDate: null },
  });
  function setUp(entries: unknown[], viewer: unknown, ownerName: string | null) {
    const list = {
      entries: signal(entries),
      fetchedAt: signal(1),
      checkedAt: signal(1),
      userId: signal(null),
      refreshing: signal(false),
      statusEdits: signal(new Map()),
      progressEdits: signal(new Map()),
      scoreEdits: signal(new Map()),
      shownProgress: () => 0,
      unsavedMediaIds: signal(new Set()),
      message: signal<string | null>(null),
      now: signal(1),
      ownerName: signal(ownerName),
      refresh: async () => undefined,
    };
    const auth = { status: signal('signedIn'), viewer: signal(viewer), message: signal(null) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ModalController, useValue: {} }] });
    TestBed.overrideProvider(ListService, { useValue: list });
    TestBed.overrideProvider(AuthService, { useValue: auth });
    TestBed.overrideProvider(ContentMarksService, { useValue: { marks } });
    return TestBed.createComponent(HomePage).componentInstance as unknown as {
      signedInTitle(): string;
      groups(): { title: string; cards: { title: string }[]; missing: string[] }[];
    };
  }

  it('shows the name saved with the list while there is no network', () => {
    expect(setUp([], null, 'me').signedInTitle()).toBe('Signed in as me');
    expect(setUp([], { id: 7, name: 'online' }, 'me').signedInTitle()).toBe('Signed in as online');
    expect(setUp([], null, null).signedInTitle()).toBe('Signed in to AniList');
  });

  it('uses romaji for a whole franchise when one piece has no English title', () => {
    const page = setUp(
      [
        {
          id: 1,
          status: 'CURRENT',
          media: media(1, 'Frieren', 'Sousou no Frieren', [link('SEQUEL', 2, null, 'Frieren 2')]),
        },
        {
          id: 2,
          status: 'CURRENT',
          media: media(2, null, 'Frieren 2', [
            link('PREQUEL', 1, 'Frieren', 'Sousou no Frieren'),
            link('SEQUEL', 3, 'Frieren 3 EN', 'Frieren 3'),
          ]),
        },
        { id: 4, status: 'CURRENT', media: media(4, 'Solo EN', 'Solo') },
      ],
      { id: 7, name: 'me' },
      null,
    );
    const [solo, franchise] = page.groups(); // By title: "Solo EN" comes before "Sousou no Frieren".
    expect(franchise.title).toBe('Sousou no Frieren');
    expect(franchise.cards.map((card) => card.title)).toEqual(['Sousou no Frieren', 'Frieren 2']);
    expect(franchise.missing).toEqual(['Frieren 3 (TV)']);
    expect(solo.cards[0].title).toBe('Solo EN');
  });

  it("names recaps and filler by the user's marks over AniList (5.9, review of #19)", () => {
    const page = setUp(
      [
        { id: 1, status: 'CURRENT', media: media(1, 'One EN', 'One', [link('SUMMARY', 2, 'Recap EN', 'Recap')]) },
        { id: 3, status: 'CURRENT', media: media(3, 'Three EN', 'Three', [link('SEQUEL', 1, 'One EN', 'One')]) },
      ],
      { id: 7, name: 'me' },
      null,
    ) as unknown as { groups(): { cards: { order: string }[]; missing: string[] }[] };
    expect(page.groups()[0].missing).toEqual(['Recap EN (TV, recap)']);
    marks.set(
      new Map([
        [2, 'main'],
        [1, 'filler'],
      ]),
    );
    try {
      const [group] = page.groups();
      expect(group.missing).toEqual(['Recap EN (TV)']);
      expect(group.cards.map((card) => card.order)).toEqual(['#1 of 3', '#2 of 3 · Filler']);
    } finally {
      marks.set(new Map());
    }
  });

  it('keeps English for a franchise whose pieces all have one', () => {
    const page = setUp(
      [
        { id: 1, status: 'CURRENT', media: media(1, 'One EN', 'One', [link('SEQUEL', 2, 'Two EN', 'Two')]) },
        { id: 2, status: 'CURRENT', media: media(2, 'Two EN', 'Two', [link('PREQUEL', 1, 'One EN', 'One')]) },
      ],
      { id: 7, name: 'me' },
      null,
    );
    expect(page.groups()[0].cards.map((card) => card.title)).toEqual(['One EN', 'Two EN']);
  });
});

describe('HomePage search in my list (B1.4)', () => {
  const entry = (id: number, status: string, english: string | null, romaji: string, more: object = {}) => ({
    id,
    status,
    progress: 0,
    media: { id: id + 100, title: { english, romaji }, format: 'TV', status: 'FINISHED', relations: [], ...more },
  });
  function setUp(viewer: unknown = { id: 7, name: 'me' }, extra: ReturnType<typeof entry>[] = []) {
    const list = {
      entries: signal([
        entry(1, 'CURRENT', 'Frieren: Beyond Journey’s End', 'Sousou no Frieren'),
        entry(2, 'PLANNING', null, 'Frieren no Mahou'),
        entry(3, 'COMPLETED', 'Re:ZERO -Starting Life in Another World-', 'Re:Zero kara Hajimeru Isekai Seikatsu'),
        entry(4, 'CURRENT', 'Solo EN', 'Solo'),
        ...extra,
      ]),
      fetchedAt: signal(1),
      checkedAt: signal(1),
      userId: signal(null),
      refreshing: signal(false),
      statusEdits: signal(new Map()),
      progressEdits: signal(new Map()),
      scoreEdits: signal(new Map()),
      shownProgress: () => 0,
      unsavedMediaIds: signal(new Set()),
      message: signal<string | null>(null),
      now: signal(1),
      ownerName: signal(null),
      refresh: async () => undefined,
    };
    const auth = { status: signal('signedIn'), viewer: signal(viewer), message: signal(null) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ModalController, useValue: {} }] });
    TestBed.overrideProvider(ListService, { useValue: list });
    TestBed.overrideProvider(AuthService, { useValue: auth });
    TestBed.overrideProvider(ContentMarksService, { useValue: { marks } });
    const fixture = TestBed.createComponent(HomePage);
    fixture.detectChanges();
    const page = fixture.componentInstance as unknown as {
      onSearch(value: string): void;
      toggle(id: number): void;
      tab(): string;
      chooseTab(status: string): void;
    };
    const element = fixture.nativeElement as HTMLElement;
    const type = (value: string) => {
      page.onSearch(value);
      fixture.detectChanges();
    };
    const titles = () => [...element.querySelectorAll('app-anime-card .title')].map((node) => node.textContent?.trim());
    return { fixture, page, element, type, titles };
  }

  it('finds part of a title in every tab at once, and names the tab of each', () => {
    const { element, type, titles } = setUp();
    expect(element.querySelector('ion-searchbar')?.getAttribute('placeholder')).toBe('Search your list');
    expect(titles()).toEqual(['Frieren: Beyond Journey’s End', 'Solo EN']); // Watching, before searching.
    type('frie');
    expect(element.querySelector('ion-segment')).toBeNull();
    expect(element.querySelector('.cards')?.getAttribute('aria-label')).toBe('Search results');
    expect(titles()).toEqual(['Frieren no Mahou', 'Frieren: Beyond Journey’s End']);
    expect([...element.querySelectorAll('app-anime-card .order')].map((node) => node.textContent?.trim())).toEqual([
      'Planning',
      'Watching',
    ]);
    expect(element.querySelector('.found')?.textContent).toContain('2 found');
    type('ZERO re');
    expect(titles()).toEqual(['Re:ZERO -Starting Life in Another World-']);
    expect(element.querySelector('.elsewhere')).toBeNull();
  });

  it('finds a namesake by the year and format its card shows (review of #23)', () => {
    const { element, type, titles } = setUp(undefined, [
      entry(5, 'COMPLETED', 'Hellsing', 'Hellsing', { seasonYear: 2001 }),
      entry(6, 'PLANNING', 'Hellsing', 'Hellsing', { seasonYear: 2006, format: 'OVA' }),
    ]);
    type('hellsing ova');
    expect(titles()).toEqual(['Hellsing (2006, OVA)']);
    type('hellsing');
    expect(titles()).toEqual(['Hellsing (2001, TV)', 'Hellsing (2006, OVA)']);
    expect(element.querySelector('.found')?.textContent).toContain('2 found');
  });

  it('says when nothing matches, and offers the same words on AniList', () => {
    const { fixture, element, type } = setUp();
    type(' naruto ');
    expect(element.querySelector('.found')?.textContent).toContain('Nothing in your list matches “naruto”.');
    const link = fixture.debugElement.query(By.css('.elsewhere')).injector.get(RouterLink);
    expect(link.urlTree?.toString()).toBe('/search?q=naruto');
  });

  it('offers no AniList search while signed out of AniList', () => {
    const { element, type } = setUp(null);
    type('naruto');
    expect(element.querySelector('.found')?.textContent).toContain('Nothing in your list matches');
    expect(element.querySelector('.elsewhere')).toBeNull();
  });

  it('goes back to the tab the user was on when the search is cleared', () => {
    const { page, element, type, titles } = setUp();
    page.chooseTab('COMPLETED');
    type('frieren');
    page.toggle(2); // A Planning card, opened from the results.
    expect(page.tab()).toBe('PLANNING');
    type('');
    expect(page.tab()).toBe('COMPLETED');
    expect(element.querySelector('ion-segment')).toBeTruthy();
    expect(titles()).toEqual(['Re:ZERO -Starting Life in Another World-']);
    expect(element.querySelector('[aria-expanded="true"]')).toBeNull();
  });

  it('keeps the tabs for text with no letters or digits', () => {
    const { element, type } = setUp();
    type(' -?! ');
    expect(element.querySelector('ion-segment')).toBeTruthy();
    expect(element.querySelector('.found')).toBeNull();
  });
});

describe('HomePage time left (B4.2)', () => {
  // 2026-12-09 18:00 on this device. The page takes the later of its own clock and the list's, so the clock is set
  // too: otherwise the 12-month window and the month of "done around" would move with the day the tests run.
  const now = new Date(2026, 11, 9, 18).getTime();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());
  function setUp() {
    const list = {
      entries: signal([
        // A franchise of two in Planning, and one anime alone.
        testEntry({ id: 1, status: 'PLANNING', episodes: 24, duration: 24, relations: [rel(2, 'SEQUEL', 2021)] }),
        testEntry({
          id: 2,
          status: 'PLANNING',
          episodes: 12,
          duration: 24,
          year: 2021,
          relations: [rel(1, 'PREQUEL')],
        }),
        testEntry({ id: 3, status: 'PLANNING', episodes: 1, duration: 120, format: 'MOVIE' }),
        testEntry({ id: 4, status: 'CURRENT', episodes: null, progress: 3 }),
        // Finished in the last 12 months: 365 episodes, so 1 a day.
        testEntry({ id: 5, status: 'COMPLETED', episodes: 365, completed: [2026, 6, 1] }),
      ]),
      fetchedAt: signal(now),
      checkedAt: signal(now),
      userId: signal(null),
      refreshing: signal(false),
      statusEdits: signal(new Map()),
      progressEdits: signal(new Map()),
      scoreEdits: signal(new Map()),
      shownProgress: () => 0,
      unsavedMediaIds: signal(new Set()),
      message: signal<string | null>(null),
      now: signal(now),
      ownerName: signal(null),
      refresh: async () => undefined,
    };
    const auth = { status: signal('signedIn'), viewer: signal({ id: 7, name: 'me' }), message: signal(null) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ModalController, useValue: {} }] });
    TestBed.overrideProvider(ListService, { useValue: list });
    TestBed.overrideProvider(AuthService, { useValue: auth });
    TestBed.overrideProvider(ContentMarksService, { useValue: { marks } });
    const fixture = TestBed.createComponent(HomePage);
    fixture.detectChanges();
    const page = fixture.componentInstance as unknown as {
      chooseTab(status: string): void;
      onSearch(value: string): void;
    };
    const element = fixture.nativeElement as HTMLElement;
    const text = (selector: string) =>
      [...element.querySelectorAll(selector)].map((node) => node.textContent?.trim().replace(/\s+/g, ' '));
    const show = (action: () => void) => {
      action();
      fixture.detectChanges();
    };
    return { page, text, show };
  }

  it('says how much is left in the tab, and when it could be done at the user’s pace', () => {
    const { page, text, show } = setUp();
    show(() => page.chooseTab('PLANNING'));
    expect(text('.backlog p')).toEqual([
      '37 episodes left · about 16 h',
      'At your pace, about 1 a day: done around Jan 2027',
    ]);
  });

  it('says how much is left of each franchise with two or more cards in the tab', () => {
    const { page, text, show } = setUp();
    show(() => page.chooseTab('PLANNING'));
    expect(text('.franchise h3')).toEqual(['Anime 1']);
    expect(text('.left')).toEqual(['36 episodes left · about 14 h']);
  });

  it('says "+" while an episode count is not known, and nothing on Completed or while searching', () => {
    const { page, text, show } = setUp();
    expect(text('.backlog p')).toEqual(['Length not known yet']); // Watching.
    show(() => page.chooseTab('COMPLETED'));
    expect(text('.backlog')).toEqual([]);
    expect(text('.left')).toEqual([]);
    show(() => page.chooseTab('PLANNING'));
    show(() => page.onSearch('anime'));
    expect(text('.backlog')).toEqual([]);
  });
});

describe('updatedLabel', () => {
  const noon = new Date(2026, 10, 25, 12).getTime();
  it('says today, yesterday or N days ago by the calendar', () => {
    expect(updatedLabel(new Date(2026, 10, 25, 0, 5).getTime(), noon)).toBe('today');
    expect(updatedLabel(new Date(2026, 10, 24, 23, 59).getTime(), noon)).toBe('yesterday');
    expect(updatedLabel(new Date(2026, 10, 20, 12).getTime(), noon)).toBe('5 days ago');
    expect(updatedLabel(noon + 1000, noon)).toBe('today');
  });
});
