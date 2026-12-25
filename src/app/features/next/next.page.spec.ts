import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { ActionSheetController, AlertController } from '@ionic/angular';

import type { ListEntry } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { ContentMarksService, type ContentMark } from '../../core/next/content-marks.service';
import { DeferralService } from '../../core/next/deferral.service';
import { FeedbackService } from '../../core/next/feedback.service';
import {
  DEFAULT_RULE_SETTINGS,
  RULESET_VERSION,
  type Deferral,
  type HiddenFranchise,
  type RuleSettings,
} from '../../core/next/rule-settings';
import { RuleSettingsService } from '../../core/next/rule-settings.service';
import { rel, testEntry } from '../../core/next/test-entries';

import { NextPage } from './next.page';

/** The page's protected parts that the deferral tests drive, as the template does. */
interface PageParts {
  editor(): { day: string; existing: Deferral[]; pieces: { mediaId: number; skip: boolean }[] } | null;
  canSave(): boolean;
  skipsAll(): boolean;
  dismissed(): void;
  message(): string | null;
  openEditor(entry: ListEntry, franchiseKey: number): void;
  setDay(day: string): void;
  move(index: number, step: -1 | 1): void;
  toggleSkip(index: number): void;
  changeRole(piece: { mediaId: number; title: string; role: string | null; marked: boolean }): Promise<void>;
  markError(): string | null;
  feedbackError(): string | null;
  notForMe(s: unknown, place: string): Promise<void>;
  suggestAgain(entry: ListEntry, franchiseKey: number): Promise<void>;
  view(): { main: { entry: ListEntry; franchiseKey: number } | null; more: unknown[] } | null;
  save(): Promise<void>;
  remove(): Promise<void>;
}

let fixture: ComponentFixture<NextPage>;
let deferrals: ReturnType<typeof deferralMock>;
let alertRole = 'destructive';
let alertValue: string | undefined;
let marks: ReturnType<typeof marksMock>;
let feedback: ReturnType<typeof feedbackMock>;
let sheetChoice: string | undefined;
let listEntries: ReturnType<typeof signal<ListEntry[] | null>>;
let changeStatus: ReturnType<typeof vi.fn>;
let changeProgress: ReturnType<typeof vi.fn>;
/** Runs while the "Not for me" menu is open, as a list refresh could. */
let whileSheetOpen: () => void = () => undefined;

function feedbackMock() {
  const hidden = signal<readonly HiddenFranchise[] | null>([]);
  return {
    hidden,
    readFailed: signal(false),
    retry: vi.fn(),
    hide: vi.fn(async (choice: HiddenFranchise['choice'], mediaId: number, franchise: readonly number[]) =>
      hidden.update((all) => [
        ...(all ?? []).filter((h) => !franchise.includes(h.mediaId)),
        { mediaId, choice, until: choice === 'not-now' ? new Date(Date.UTC(2099, 0, 1)) : null },
      ]),
    ),
    undo: vi.fn(async (_mediaId: number, franchise: readonly number[]) =>
      hidden.update((all) => (all ?? []).filter((h) => !franchise.includes(h.mediaId))),
    ),
    watched: vi.fn(async () => undefined),
  };
}
let rules: {
  settings: ReturnType<typeof signal<Readonly<RuleSettings> | null>>;
  custom: ReturnType<typeof signal<boolean>>;
  readFailed: ReturnType<typeof signal<boolean>>;
  retry: ReturnType<typeof vi.fn>;
};

function marksMock() {
  const saved = signal<ReadonlyMap<number, ContentMark> | null>(new Map());
  return {
    marks: saved,
    readFailed: signal(false),
    retry: vi.fn(),
    set: vi.fn(async (mediaId: number, mark: ContentMark | null) =>
      saved.update((all) => {
        const next = new Map(all);
        if (mark) next.set(mediaId, mark);
        else next.delete(mediaId);
        return next;
      }),
    ),
  };
}

function deferralMock(saved: Deferral[] | null) {
  const list = signal<readonly Deferral[] | null>(saved);
  return {
    deferrals: list,
    readFailed: signal(false),
    retry: vi.fn(),
    put: vi.fn(async (d: Deferral, replaces: readonly number[] = []) =>
      list.update((all) => [...(all ?? []).filter((x) => x.mediaId !== d.mediaId && !replaces.includes(x.mediaId)), d]),
    ),
    remove: vi.fn(async (ids: readonly number[]) =>
      list.update((all) => (all ?? []).filter((x) => !ids.includes(x.mediaId))),
    ),
  };
}

function render(entries: ListEntry[] | null, saved: Deferral[] | null = []): HTMLElement {
  deferrals = deferralMock(saved);
  marks = marksMock();
  rules = {
    settings: signal<Readonly<RuleSettings> | null>(DEFAULT_RULE_SETTINGS),
    custom: signal(false),
    readFailed: signal(false),
    retry: vi.fn(),
  };
  feedback = feedbackMock();
  listEntries = signal(entries);
  changeStatus = vi.fn(async (id: number, status: string) =>
    listEntries.update((all) => (all ?? []).map((e) => (e.id === id ? { ...e, status } : e)) as ListEntry[]),
  );
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  changeProgress = vi.fn(async (id: number, progress: number, status: string) => {
    listEntries.update((all) => (all ?? []).map((e) => (e.id === id ? { ...e, progress, status } : e)) as ListEntry[]);
    return true;
  });
  TestBed.overrideProvider(ListService, {
    useValue: { entries: listEntries, userId: signal(5), changeStatus, changeProgress },
  });
  TestBed.overrideProvider(FeedbackService, { useValue: feedback });
  TestBed.overrideProvider(ActionSheetController, {
    useValue: {
      create: async () => ({
        present: async () => undefined,
        onDidDismiss: async () => {
          whileSheetOpen();
          return { data: sheetChoice };
        },
      }),
    },
  });
  TestBed.overrideProvider(DeferralService, { useValue: deferrals });
  TestBed.overrideProvider(ContentMarksService, { useValue: marks });
  TestBed.overrideProvider(RuleSettingsService, { useValue: rules });
  TestBed.overrideProvider(AlertController, {
    useValue: {
      create: async () => ({
        present: async () => undefined,
        onDidDismiss: async () => ({ role: alertRole, data: { values: alertValue } }),
      }),
    },
  });
  fixture = TestBed.createComponent(NextPage);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const parts = () => fixture.componentInstance as unknown as PageParts;

/** A JUJUTSU KAISEN-like franchise: the movie 10 comes before season 1 on AniList, season 3 is still to watch. */
const done = { status: 'COMPLETED' as const, score: 10, completed: [2020, 1, 1] as [number, number, number] };
const jjk = () => [
  testEntry({ ...done, id: 10, format: 'MOVIE', episodes: 1, relations: [rel(1, 'SEQUEL')] }),
  testEntry({ ...done, id: 1, relations: [rel(10, 'PREQUEL'), rel(2, 'SEQUEL', 2023)] }),
  testEntry({ ...done, id: 2, year: 2023, relations: [rel(1, 'PREQUEL'), rel(3, 'SEQUEL', 2026)] }),
  testEntry({ id: 3, year: 2026, relations: [rel(2, 'PREQUEL', 2023)] }),
];

describe('NextPage', () => {
  it('shows the main pick with its reasons, the moods, and the Waiting, Coming and Cleanup lists', () => {
    // Relative to today, like the page itself, so the item stays under the 2-year rule whenever the test runs.
    const thisYear = new Date().getUTCFullYear();
    const page = render([
      testEntry({ id: 10, status: 'COMPLETED', score: 10, genres: ['Sports'] }),
      testEntry({ id: 1, genres: ['Sports'], averageScore: 95 }),
      testEntry({ id: 2, episodes: 50 }),
      testEntry({ id: 3, status: 'COMPLETED', score: 9, completed: [thisYear, 1, 1], relations: [rel(4, 'SEQUEL')] }),
      testEntry({ id: 4, relations: [rel(3, 'PREQUEL'), rel(5, 'SUMMARY')] }),
      testEntry({ id: 5, format: 'MOVIE' }),
      testEntry({ id: 6, mediaStatus: 'NOT_YET_RELEASED' }),
      testEntry({ id: 7, status: 'CURRENT', progress: 40, mediaStatus: 'RELEASING', episodes: null }),
    ]);
    const main = page.querySelector('.main');
    expect(main?.querySelector('h2')?.textContent).toBe('Anime 1');
    expect(main?.querySelector('.badge')?.textContent).toBe('New');
    expect(main?.textContent).toContain('You rate Sports 10.0 on average');
    expect(main?.textContent).toContain('AniList users rate it 95%');
    expect(page.querySelector('.alternatives')?.textContent).toContain('A big binge');
    expect(page.querySelector('[aria-label="Waiting"]')?.textContent).toContain(
      `Opens 1 Jan ${thisYear + 2} · 2-year rule`,
    );
    expect(page.querySelector('[aria-label="Airing weekly"]')?.textContent).toContain('On episode 40');
    expect(page.querySelector('[aria-label="Coming"]')?.textContent).toContain('Not released yet');
    expect(page.querySelector('[aria-label="Cleanup"]')?.textContent).toContain('Anime 5');
    expect(page.querySelector('[aria-label="Cleanup"]')?.textContent).toContain(
      'Recap, not needed (AniList calls it a summary or compilation)',
    );
    expect(page.querySelector('.credit')?.textContent).toContain(`Rules version ${RULESET_VERSION}`);
  });

  it('only counts the missing pieces after the pick, without a one-line watch order', () => {
    const page = render([
      testEntry({
        id: 1,
        status: 'CURRENT',
        progress: 3,
        relations: [rel(2, 'SEQUEL', 2021, { format: 'MOVIE' }), rel(3, 'SIDE_STORY', 2022, { format: 'MOVIE' })],
      }),
    ]);
    expect(page.querySelector('.main h2')?.textContent).toBe('Anime 1');
    expect(page.querySelector('[aria-label="Watch order"]')).toBeNull();
    expect(page.querySelector('.more')?.textContent?.trim()).toBe('+2 later pieces not in your list');
  });

  it('asks to load the list first when there is none', () => {
    expect(render(null).textContent).toContain('Load your list on the List page first.');
  });

  it('says when there is nothing to suggest', () => {
    expect(render([testEntry({ id: 1, status: 'COMPLETED', score: 8 })]).textContent).toContain(
      'Nothing to suggest yet',
    );
  });
  it('shows nothing until the deferrals are read, so a held franchise never shows for a moment', () => {
    const page = render(jjk(), null);
    expect(page.querySelector('.main')).toBeNull();
    expect(page.textContent).not.toContain('Load your list');
  });

  it('defers a franchise with its own order and a skipped piece, and lists it under Waiting (5.7)', async () => {
    const page = render(jjk());
    expect(page.querySelector('.main h2')?.textContent).toBe('Anime 3');
    expect(page.querySelector('.main .defer')?.textContent?.trim()).toBe('Defer');
    const pick = jjk()[3];
    parts().openEditor(pick, 1);
    expect(
      parts()
        .editor()
        ?.pieces.map((p) => p.mediaId),
    ).toEqual([10, 1, 2, 3]);
    expect(parts().canSave()).toBe(false);
    parts().setDay('2099-11-01');
    parts().move(0, 1);
    parts().move(0, -1); // the first piece never moves up
    parts().toggleSkip(2);
    parts().toggleSkip(2);
    expect(parts().canSave()).toBe(true);
    await parts().save();
    expect(deferrals.put).toHaveBeenCalledWith(
      { mediaId: 3, notBefore: new Date(Date.UTC(2099, 10, 1)), order: [1, 10, 2, 3], skip: [] },
      [],
    );
    expect(parts().editor()).toBeNull();
    fixture.detectChanges();
    expect(page.querySelector('.main')).toBeNull();
    const waiting = page.querySelector('[aria-label="Waiting"]');
    expect(waiting?.textContent).toContain('Opens 1 Nov 2099 · deferred');
    expect(waiting?.querySelector('ion-button')?.getAttribute('aria-label')).toBe('Edit deferral of Anime 3');
  });

  it('opens a saved deferral with its date, order and skipped pieces, and keeps them after the date (decision Γ)', () => {
    const saved = { mediaId: 3, notBefore: new Date(Date.UTC(2020, 0, 1)), order: [1, 10, 2, 3], skip: [10] };
    const page = render(jjk(), [saved]);
    expect(page.querySelector('.main .defer')?.textContent?.trim()).toBe('Edit deferral');
    expect(page.querySelector('[aria-label="Watch order"]')?.textContent).not.toContain('Anime 10');
    parts().openEditor(jjk()[3], 1);
    const editor = parts().editor();
    expect(editor?.day).toBe('2020-01-01');
    expect(editor?.existing).toEqual([saved]);
    expect(editor?.pieces.map((p) => [p.mediaId, p.skip])).toEqual([
      [1, false],
      [10, true],
      [2, false],
      [3, false],
    ]);
  });

  it('removes a deferral only after the in-app confirm', async () => {
    const saved = { mediaId: 3, notBefore: new Date(Date.UTC(2099, 0, 1)), order: [], skip: [] };
    render(jjk(), [saved]);
    parts().openEditor(jjk()[3], 1);
    alertRole = 'cancel';
    await parts().remove();
    expect(deferrals.remove).not.toHaveBeenCalled();
    alertRole = 'destructive';
    await parts().remove();
    expect(deferrals.remove).toHaveBeenCalledWith([3]);
    expect(parts().editor()).toBeNull();
  });

  it('keeps the sheet open with a message when the device cannot save', async () => {
    render(jjk());
    deferrals.put.mockRejectedValueOnce(new Error('Disk full'));
    parts().openEditor(jjk()[3], 1);
    parts().setDay('2099-01-01');
    await parts().save();
    expect(parts().editor()).not.toBeNull();
    expect(parts().message()).toBe('Could not save on this device. Try again.');
  });
  it('makes the deferral window a group on Android, so TalkBack does not read it in one go (B7.3)', () => {
    const platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    const page = render(jjk());
    platform.mockRestore();
    expect(page.querySelector('ion-modal')?.getAttribute('role')).toBe('group');
  });

  it('lists the other suggestions under More suggestions, each with Defer (5.7)', () => {
    const page = render([1, 2, 3, 4, 5, 6].map((id) => testEntry({ id })));
    const more = page.querySelector('[aria-label="More suggestions"]');
    const buttons = [...(more?.querySelectorAll('ion-button') ?? [])];
    expect(buttons.length).toBe(8); // six, less the main pick and the one "new" mood; Defer and Not for me each (5.8)
    expect(buttons[0].getAttribute('aria-label')).toMatch(/^Defer Anime \d$/);
    expect(buttons[1].getAttribute('aria-label')).toMatch(/^Not for me: Anime \d$/);
    expect(more?.textContent).toContain('New · 12 episodes');
  });
  it('refuses to skip every piece still to watch, so the deferral stays somewhere to edit (review of #18)', async () => {
    render(jjk());
    parts().openEditor(jjk()[3], 1);
    parts().setDay('2099-01-01');
    parts().toggleSkip(3); // season 3, the only piece still to watch
    expect(parts().skipsAll()).toBe(true);
    expect(parts().canSave()).toBe(false);
    await parts().save();
    expect(deferrals.put).not.toHaveBeenCalled();
    parts().toggleSkip(0); // a watched piece may be skipped
    parts().toggleSkip(3);
    expect(parts().canSave()).toBe(true);
  });

  it('does not count a piece marked filler as one still to watch, and counts it again once unmarked (review of #19)', async () => {
    const entries = [...jjk(), testEntry({ id: 4, format: 'OVA', episodes: 2, relations: [rel(3, 'PREQUEL', 2026)] })];
    render(entries);
    parts().openEditor(entries[3], 1);
    parts().setDay('2099-01-01');
    parts().toggleSkip(3); // season 3; the OVA is still to watch
    expect(parts().skipsAll()).toBe(false);
    alertRole = 'confirm';
    alertValue = 'filler';
    await parts().changeRole({ mediaId: 4, title: 'Anime 4', role: 'main', marked: false });
    expect(parts().skipsAll()).toBe(true); // the plan leaves the filler OVA out, so nothing would be held
    alertValue = 'anilist';
    await parts().changeRole({ mediaId: 4, title: 'Anime 4', role: 'filler', marked: true });
    expect(parts().skipsAll()).toBe(false);
    alertRole = 'destructive';
    alertValue = undefined;
  });

  it('tags a one-piece pick next to its badge, where there is no watch order (review of #19)', () => {
    const page = render([testEntry({ id: 2, format: 'MOVIE', episodes: 1 })]);
    expect(page.querySelector('.plan')).toBeNull();
    expect(page.querySelector('.main .role')?.textContent?.trim()).toBe('Uncertain');
  });

  it('does not count a piece that is not out yet as one still to watch: it goes to Coming, with no Edit', () => {
    const entries = [
      ...jjk(),
      testEntry({ id: 5, status: 'CURRENT', mediaStatus: 'NOT_YET_RELEASED', relations: [rel(3, 'PREQUEL', 2026)] }),
    ];
    render(entries);
    parts().openEditor(entries[3], 1);
    parts().setDay('2099-01-01');
    expect(
      parts()
        .editor()
        ?.pieces.map((p) => p.mediaId),
    ).toEqual([10, 1, 2, 3, 5]);
    parts().toggleSkip(3);
    expect(parts().skipsAll()).toBe(true);
  });

  it('forgets the sheet once it is dismissed, so it opens again later (review of #18)', () => {
    render(jjk());
    parts().openEditor(jjk()[3], 1);
    parts().dismissed();
    expect(parts().editor()).toBeNull();
    parts().openEditor(jjk()[3], 1);
    expect(parts().editor()).not.toBeNull();
  });

  it('tags movies and OVAs in the watch order with their role from AniList, and TV seasons not (5.9)', () => {
    const page = render([
      testEntry({ id: 1, relations: [rel(2, 'SIDE_STORY'), rel(3, 'SEQUEL', 2021)] }),
      testEntry({ id: 2, format: 'OVA', episodes: 2 }),
      testEntry({ id: 3, year: 2021, format: 'MOVIE', episodes: 1, relations: [rel(1, 'PREQUEL')] }),
    ]);
    const tags = [...page.querySelectorAll('.plan .role')].map((tag) => tag.textContent?.trim());
    expect(tags).toEqual(['Side story', 'Main story']);
    expect(page.querySelector('.plan .role')?.getAttribute('aria-label')).toBe(
      'Anime 2: Side story, from AniList. Change',
    );
  });

  it("marks a piece filler: it leaves the plan for Cleanup, says why, and goes back to AniList's role (5.9)", async () => {
    const entries = [
      testEntry({ id: 1, relations: [rel(2, 'SIDE_STORY')] }),
      testEntry({ id: 2, format: 'OVA', episodes: 2 }),
    ];
    const page = render(entries);
    const ova = { mediaId: 2, title: 'Anime 2', role: 'side', marked: false };
    alertRole = 'confirm';
    alertValue = 'filler';
    await parts().changeRole(ova);
    fixture.detectChanges();
    expect(marks.set).toHaveBeenCalledWith(2, 'filler');
    expect(page.querySelector('.plan')).toBeNull();
    const cleanup = page.querySelector('[aria-label="Cleanup"]');
    expect(cleanup?.textContent).toContain('Filler, not needed (you marked it filler)');

    alertValue = 'anilist';
    await parts().changeRole({ ...ova, role: 'filler', marked: true });
    fixture.detectChanges();
    expect(marks.set).toHaveBeenLastCalledWith(2, null);
    expect(page.querySelector('[aria-label="Cleanup"]')).toBeNull();
    alertRole = 'destructive';
    alertValue = undefined;
  });

  it('changes nothing on Cancel, and says so when the mark cannot be saved (5.9)', async () => {
    render([testEntry({ id: 1, relations: [rel(2, 'SIDE_STORY')] }), testEntry({ id: 2, format: 'OVA' })]);
    const ova = { mediaId: 2, title: 'Anime 2', role: 'side', marked: false };
    alertRole = 'cancel';
    alertValue = 'filler';
    await parts().changeRole(ova);
    expect(marks.set).not.toHaveBeenCalled();
    alertRole = 'confirm';
    marks.set.mockRejectedValueOnce(new Error('Disk full'));
    await parts().changeRole(ova);
    expect(parts().markError()).toContain('Could not save your mark');
    alertRole = 'destructive';
    alertValue = undefined;
  });

  it("suggests by the user's rules, and says so under the page (5.6)", () => {
    // The 2-year rule holds season 2 back; with it off, season 2 is the pick.
    const thisYear = new Date().getUTCFullYear();
    const entries = [
      testEntry({ id: 1, status: 'COMPLETED', score: 9, completed: [thisYear, 1, 1], relations: [rel(2, 'SEQUEL')] }),
      testEntry({ id: 2, relations: [rel(1, 'PREQUEL')] }),
    ];
    const page = render(entries);
    expect(page.querySelector('.main')).toBeNull();
    expect(page.querySelector('.credit')?.textContent).not.toContain('your settings');
    rules.settings.set({ ...DEFAULT_RULE_SETTINGS, sequelGapMonths: 0 });
    rules.custom.set(true);
    fixture.detectChanges();
    expect(page.querySelector('.main h2')?.textContent).toBe('Anime 2');
    expect(page.querySelector('.credit')?.textContent).toContain(`Rules version ${RULESET_VERSION} · your settings`);
  });

  it('shows nothing until the rules are read, and opens the Rules page from the header (5.6)', () => {
    const page = render(jjk());
    expect(page.querySelector('ion-button[aria-label="Your rules"]')?.getAttribute('routerLink')).toBe('/settings');
    rules.settings.set(null);
    fixture.detectChanges();
    expect(page.querySelector('.main')).toBeNull();
  });

  it('says when the saved deferrals could not be read, and reads them again when the page opens', () => {
    const page = render(jjk());
    deferrals.readFailed.set(true);
    fixture.detectChanges();
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('Your deferrals could not be read');
    fixture.componentInstance.ionViewWillEnter();
    expect(deferrals.retry).toHaveBeenCalled();
  });
  it('"Not now" moves the main pick to the end of More with its day, and Undo brings it back (5.8)', async () => {
    const page = render([testEntry({ id: 1, genres: ['Sports'] }), testEntry({ id: 2 })]);
    const main = parts().view()?.main;
    expect(main?.entry.media.id).toBe(1);
    sheetChoice = 'not-now';
    await parts().notForMe(main, 'main');
    fixture.detectChanges();
    expect(feedback.hide).toHaveBeenCalledWith('not-now', 1, [1], {
      place: 'main',
      rank: 1,
      kind: 'new',
      ownSettings: false,
    });
    expect(page.querySelector('.main h2')?.textContent).toBe('Anime 2');
    const more = page.querySelector('[aria-label="More suggestions"]');
    expect(more?.textContent).toContain('not now until 1 Jan 2099');
    expect(more?.querySelector('ion-button[aria-label="Suggest Anime 1 again"]')).not.toBeNull();
    await parts().suggestAgain(main!.entry, main!.franchiseKey);
    fixture.detectChanges();
    expect(page.querySelector('.main h2')?.textContent).toBe('Anime 1');
    sheetChoice = undefined;
  });

  it('"Not interested" hides the franchise and lists it under Hidden by you, with Undo (5.8)', async () => {
    const page = render([testEntry({ id: 1, genres: ['Sports'] }), testEntry({ id: 2 })]);
    sheetChoice = 'not-interested';
    await parts().notForMe(parts().view()?.main, 'main');
    fixture.detectChanges();
    expect(page.querySelector('.main h2')?.textContent).toBe('Anime 2');
    expect(page.querySelector('[aria-label="Hidden by you"]')?.textContent).toContain('Anime 1');
    expect(page.querySelector('[aria-label="More suggestions"]')).toBeNull();
    sheetChoice = undefined;
  });

  it('"Already watched" asks, then sends Completed with the last episode to AniList and logs the press (5.8)', async () => {
    render([testEntry({ id: 1, genres: ['Sports'], status: 'CURRENT', progress: 8 }), testEntry({ id: 2 })]);
    const main = parts().view()?.main;
    sheetChoice = 'already-watched';
    alertRole = 'cancel';
    await parts().notForMe(main, 'main');
    expect(changeProgress).not.toHaveBeenCalled();
    alertRole = 'confirm';
    await parts().notForMe(main, 'main');
    expect(changeProgress).toHaveBeenCalledWith(main?.entry.id, 12, 'COMPLETED', expect.any(Function));
    expect(feedback.watched).toHaveBeenCalledWith(1, { place: 'main', rank: 1, kind: 'continue', ownSettings: false });
    sheetChoice = undefined;
    alertRole = 'destructive';
  });

  it('sends only the status when AniList has no episode count yet (review of #21)', async () => {
    render([testEntry({ id: 1, episodes: null })]);
    sheetChoice = 'already-watched';
    alertRole = 'confirm';
    const main = parts().view()?.main;
    await parts().notForMe(main, 'main');
    expect(changeStatus).toHaveBeenCalledWith(main?.entry.id, 'COMPLETED', expect.any(Function));
    expect(changeProgress).not.toHaveBeenCalled();
    sheetChoice = undefined;
    alertRole = 'destructive';
  });

  it('says so when AniList did not take "Already watched", and logs nothing (5.8)', async () => {
    render([testEntry({ id: 1, genres: ['Sports'] })]);
    changeProgress.mockResolvedValueOnce(false);
    sheetChoice = 'already-watched';
    alertRole = 'confirm';
    await parts().notForMe(parts().view()?.main, 'main');
    expect(parts().feedbackError()).toContain('could not be marked Completed on AniList');
    expect(feedback.watched).not.toHaveBeenCalled();
    sheetChoice = undefined;
    alertRole = 'destructive';
  });

  it('keeps the place it had when the menu opened, even if the page changes meanwhile (review of #21)', async () => {
    render([testEntry({ id: 1, genres: ['Sports'] }), testEntry({ id: 2 })]);
    const main = parts().view()?.main;
    sheetChoice = 'not-now';
    whileSheetOpen = () => listEntries.update((all) => [...(all ?? [])]); // a refresh builds a new view
    await parts().notForMe(main, 'main');
    expect(feedback.hide).toHaveBeenCalledWith('not-now', 1, [1], {
      place: 'main',
      rank: 1,
      kind: 'new',
      ownSettings: false,
    });
    whileSheetOpen = () => undefined;
    sheetChoice = undefined;
  });

  it('says the rest is under "Not now" when nothing else is left to suggest (review of #21)', async () => {
    const page = render([testEntry({ id: 1 })]);
    sheetChoice = 'not-now';
    await parts().notForMe(parts().view()?.main, 'main');
    fixture.detectChanges();
    expect(page.querySelector('.main')).toBeNull();
    expect(page.textContent).toContain('Everything left is set to "Not now"');
    expect(page.textContent).not.toContain('Nothing to suggest yet');
    sheetChoice = undefined;
  });

  it('changes nothing on Cancel, says when feedback cannot be saved, and waits for the saved feedback (5.8)', async () => {
    const page = render([testEntry({ id: 1 })]);
    sheetChoice = undefined;
    await parts().notForMe(parts().view()?.main, 'main');
    expect(feedback.hide).not.toHaveBeenCalled();
    feedback.hide.mockRejectedValueOnce(new Error('Disk full'));
    sheetChoice = 'not-now';
    await parts().notForMe(parts().view()?.main, 'main');
    expect(parts().feedbackError()).toBe('Could not save this on the device. Try again.');
    feedback.readFailed.set(true);
    feedback.hidden.set(null);
    fixture.detectChanges();
    expect(page.querySelector('.main')).toBeNull();
    expect(page.textContent).toContain('could not be read on this device, so they are not used now');
    fixture.componentInstance.ionViewWillEnter();
    expect(feedback.retry).toHaveBeenCalled();
    sheetChoice = undefined;
  });
});
