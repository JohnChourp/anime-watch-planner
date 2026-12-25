import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AlertController, ModalController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import type { ListEntry, ListStatus } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';

import { AnimeCardComponent } from './anime-card.component';
import { ScoreSheetComponent } from './score-sheet.component';

describe('AnimeCardComponent score (B1.1)', () => {
  const entry = (score: number, status: ListStatus = 'CURRENT'): ListEntry =>
    ({
      id: 1,
      status,
      progress: 11,
      score,
      media: { id: 101, episodes: 12, title: { romaji: 'Bravo', english: null } },
    }) as ListEntry;

  function setUp({
    score = 0,
    answer = 'confirm',
    sheet = { data: 8 as number | null, role: 'score' },
    open = false,
    saved = true,
    saves = 'COMPLETED' as ListStatus,
    duringSheet = (): void => undefined,
  } = {}) {
    const order: string[] = [];
    const entries = signal([entry(score)]);
    const list = {
      entries,
      fetchedAt: signal(null),
      progressEdits: signal(new Map()),
      statusEdits: signal(new Map()),
      scoreEdits: signal(new Map()),
      shownProgress: (e: ListEntry) => e.progress,
      shownScore: (e: ListEntry) => e.score,
      canSelectStatus: () => true,
      changeProgress: vi.fn(async () => {
        // A real wait, so a question that does not wait for the reply shows up first.
        await new Promise((resolve) => setTimeout(resolve));
        if (saved) entries.set([entry(score, saves)]);
        order.push('completed');
        return saved;
      }),
      changeStatus: vi.fn(async (_id: number, status: ListStatus) => entries.set([entry(score, status)])),
      changeScore: vi.fn(async () => {
        order.push('score');
        return true;
      }),
    };
    const alert = { present: async () => undefined, onDidDismiss: async () => ({ role: answer }) };
    const alerts = { create: vi.fn(async (_options: object) => alert) };
    const modal = {
      present: vi.fn(async () => {
        order.push('question');
      }),
      onDidDismiss: async () => {
        duringSheet();
        return sheet;
      },
    };
    const modals = { create: vi.fn(async () => modal) };
    TestBed.configureTestingModule({
      providers: [
        { provide: ListService, useValue: list },
        { provide: AuthService, useValue: { viewer: signal({ id: 7, name: 'me' }) } },
        { provide: AlertController, useValue: alerts },
        { provide: ModalController, useValue: modals },
      ],
    });
    const fixture = TestBed.createComponent(AnimeCardComponent);
    fixture.componentRef.setInput('entry', entry(score));
    fixture.componentRef.setInput('title', 'Bravo');
    fixture.componentRef.setInput('open', open);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const detect = () => fixture.detectChanges();
    return { card: fixture.componentInstance, element, list, modals, alerts, order, detect };
  }

  it('asks once Completed is saved, then sends the score', async () => {
    const { card, list, modals, order } = setUp();
    await card['plusOne']();
    expect(order).toEqual(['completed', 'question', 'score']);
    expect(modals.create).toHaveBeenCalledWith(
      expect.objectContaining({ component: ScoreSheetComponent, componentProps: { title: 'Bravo' } }),
    );
    expect(list.changeScore).toHaveBeenCalledExactlyOnceWith(1, 8, expect.any(Function));
  });

  it('opens as a group on Android, so TalkBack does not read it in one go (B7.3)', async () => {
    const platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    const { card, modals } = setUp();
    await card['plusOne']();
    platform.mockRestore();
    expect(modals.create).toHaveBeenCalledWith(
      expect.objectContaining({ htmlAttributes: { 'aria-label': 'Your score?', role: 'group' } }),
    );
  });

  it('does not ask when Completed was not saved', async () => {
    const { card, list, modals } = setUp({ saved: false });
    await card['plusOne']();
    expect(modals.create).not.toHaveBeenCalled();
    expect(list.changeScore).not.toHaveBeenCalled();
  });

  it('puts Completed back before it asks, when AniList kept another status', async () => {
    const { card, list, modals } = setUp({ saves: 'CURRENT' });
    await card['plusOne']();
    expect(list.changeStatus).toHaveBeenCalledExactlyOnceWith(1, 'COMPLETED', expect.any(Function));
    expect(modals.create).toHaveBeenCalledTimes(1);
  });

  it('keeps a status changed elsewhere while the question is open', async () => {
    let elsewhere = (): void => undefined;
    const { card, list } = setUp({ sheet: { data: null, role: 'cancel' }, duringSheet: () => elsewhere() });
    elsewhere = () => list.entries.set([entry(0, 'REPEATING')]);
    await card['plusOne']();
    expect(list.entries()[0].status).toBe('REPEATING');
    expect(list.changeStatus).not.toHaveBeenCalled();
  });

  it('a score on its way comes before a finished status message, and a failure shows on the card', () => {
    const { element, list, detect } = setUp({ open: true });
    const feedback = () => element.querySelector('.feedback')!.textContent!.trim();
    list.statusEdits.set(new Map([[1, { mediaId: 101, pending: null, message: 'Saved to AniList.' }]]));
    detect();
    expect(feedback()).toBe('Saved to AniList.');
    list.scoreEdits.set(new Map([[1, { mediaId: 101, pending: 8, message: 'Saving the score' }]]));
    detect();
    expect(feedback()).toBe('Saving the score');
    list.scoreEdits.set(new Map([[1, { mediaId: 101, pending: null, problem: true, message: 'Not saved' }]]));
    detect();
    expect(element.querySelector('.card-note.problem')!.textContent).toBe('Not saved');
    expect(feedback()).toBe('Saved to AniList.');
  });

  it('a failure shows on the closed card too', () => {
    const { element, list, detect } = setUp();
    list.scoreEdits.set(new Map([[1, { mediaId: 101, pending: null, problem: true, message: 'Not saved' }]]));
    detect();
    expect(element.querySelector('.card-note.problem')!.textContent).toBe('Not saved');
  });

  it('says so when the score from the question is not saved, as its card is in another tab', async () => {
    const { card, list, alerts } = setUp();
    list.changeScore.mockImplementation(async () => {
      list.scoreEdits.set(new Map([[1, { mediaId: 101, pending: null, problem: true, message: 'Not saved' }]]));
      return false;
    });
    await card['plusOne']();
    expect(alerts.create).toHaveBeenCalledTimes(2);
    expect(alerts.create).toHaveBeenLastCalledWith(expect.objectContaining({ header: 'Bravo', message: 'Not saved' }));
  });

  it('says nothing more when the score from the question is saved', async () => {
    const { card, alerts } = setUp();
    await card['plusOne']();
    expect(alerts.create).toHaveBeenCalledTimes(1);
  });

  it('never asks for a title that has a score (decision 1Α)', async () => {
    const { card, list, modals } = setUp({ score: 7 });
    await card['plusOne']();
    expect(list.changeProgress).toHaveBeenCalledTimes(1);
    expect(modals.create).not.toHaveBeenCalled();
  });

  it('never asks after "Not now"', async () => {
    const { card, modals } = setUp({ answer: 'cancel' });
    await card['plusOne']();
    expect(modals.create).not.toHaveBeenCalled();
  });

  it('sends no score for Skip or a swipe', async () => {
    for (const role of ['cancel', 'backdrop', 'gesture']) {
      TestBed.resetTestingModule();
      const { card, list } = setUp({ sheet: { data: null, role } });
      await card['plusOne']();
      expect(list.changeProgress).toHaveBeenCalledTimes(1);
      expect(list.changeScore).not.toHaveBeenCalled();
    }
  });

  it('shows the score on the open card and changes it with one tap', () => {
    const { element, list } = setUp({ score: 7, open: true });
    const button = (label: string) => element.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    expect(button('Score 7').getAttribute('aria-pressed')).toBe('true');
    expect(element.querySelectorAll('app-score-picker [aria-pressed="true"]').length).toBe(1);
    button('Score 9').click();
    expect(list.changeScore).toHaveBeenLastCalledWith(1, 9, expect.any(Function));
    element.querySelector<HTMLButtonElement>('.clear')!.click();
    expect(list.changeScore).toHaveBeenLastCalledWith(1, 0, expect.any(Function));
  });

  it('a score with a decimal from AniList shows in words, and no score offers no removal', () => {
    const decimal = setUp({ score: 8.5, open: true });
    expect(decimal.element.querySelector('app-score-picker legend')!.textContent).toBe('Score: 8.5');
    expect(decimal.element.querySelector('app-score-picker [aria-pressed="true"]')).toBeNull();
    TestBed.resetTestingModule();
    const none = setUp({ open: true });
    expect(none.element.querySelector('app-score-picker legend')!.textContent).toBe('Score');
    expect(none.element.querySelector('.clear')).toBeNull();
  });
});

describe('ScoreSheetComponent (B1.1)', () => {
  function setUp() {
    const modals = { dismiss: vi.fn(async () => true) };
    TestBed.configureTestingModule({ providers: [{ provide: ModalController, useValue: modals }] });
    const fixture = TestBed.createComponent(ScoreSheetComponent);
    fixture.componentRef.setInput('title', 'Bravo');
    fixture.detectChanges();
    return { element: fixture.nativeElement as HTMLElement, modals };
  }

  it('names the title and answers with the score tapped', () => {
    const { element, modals } = setUp();
    expect(element.textContent).toContain('Bravo');
    element.querySelector<HTMLButtonElement>('[aria-label="Score 10"]')!.click();
    expect(modals.dismiss).toHaveBeenCalledExactlyOnceWith(10, 'score');
  });

  it('Skip answers with no score', () => {
    const { element, modals } = setUp();
    [...element.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Skip')!.click();
    expect(modals.dismiss).toHaveBeenCalledExactlyOnceWith(null, 'cancel');
  });
});
