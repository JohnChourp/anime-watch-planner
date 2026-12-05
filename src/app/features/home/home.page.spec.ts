import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AlertController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import { ListService } from '../../core/list/list.service';
import { ContentMarksService } from '../../core/next/content-marks.service';

import { HomePage, updatedLabel } from './home.page';

/** The user's content marks (task 5.9) the List page reads; empty unless a test sets some. */
const marks = signal<ReadonlyMap<number, string> | null>(new Map());

describe('HomePage', () => {
  let component: HomePage;
  let fixture: ComponentFixture<HomePage>;

  beforeEach(async () => {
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
      refreshing: signal(false),
      statusEdits: signal(new Map()),
      progressEdits: signal(new Map()),
      shownProgress: () => 0,
      unsavedMediaIds: signal(new Set()),
      message: signal<string | null>(null),
      now: signal(noon),
      refresh: async () => undefined,
    };
    const auth = { status: signal('signedIn'), viewer: signal({ id: 7, name: 'me' }), message: signal(null) };
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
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
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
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
        message: expect.stringContaining('Your deferrals, marks, rules and feedback stay on this device.'),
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
      refreshing: signal(false),
      statusEdits: signal(new Map()),
      progressEdits: signal(new Map()),
      shownProgress: () => 0,
      unsavedMediaIds: signal(new Set()),
      message: signal<string | null>(null),
      now: signal(1),
      ownerName: signal(ownerName),
      refresh: async () => undefined,
    };
    const auth = { status: signal('signedIn'), viewer: signal(viewer), message: signal(null) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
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

describe('updatedLabel', () => {
  const noon = new Date(2026, 10, 25, 12).getTime();
  it('says today, yesterday or N days ago by the calendar', () => {
    expect(updatedLabel(new Date(2026, 10, 25, 0, 5).getTime(), noon)).toBe('today');
    expect(updatedLabel(new Date(2026, 10, 24, 23, 59).getTime(), noon)).toBe('yesterday');
    expect(updatedLabel(new Date(2026, 10, 20, 12).getTime(), noon)).toBe('5 days ago');
    expect(updatedLabel(noon + 1000, noon)).toBe('today');
  });
});
