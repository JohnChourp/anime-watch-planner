import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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
  } = {}) {
    const order: string[] = [];
    const list = {
      entries: signal([entry(score)]),
      fetchedAt: signal(null),
      progressEdits: signal(new Map()),
      statusEdits: signal(new Map()),
      scoreEdits: signal(new Map()),
      shownProgress: (e: ListEntry) => e.progress,
      shownScore: (e: ListEntry) => e.score,
      canSelectStatus: () => true,
      changeProgress: vi.fn(async () => {
        order.push('completed');
        return true;
      }),
      changeStatus: vi.fn(async () => undefined),
      changeScore: vi.fn(async () => {
        order.push('score');
        return true;
      }),
    };
    const alert = { present: async () => undefined, onDidDismiss: async () => ({ role: answer }) };
    const modal = {
      present: vi.fn(async () => {
        order.push('question');
      }),
      onDidDismiss: async () => sheet,
    };
    const modals = { create: vi.fn(async () => modal) };
    TestBed.configureTestingModule({
      providers: [
        { provide: ListService, useValue: list },
        { provide: AuthService, useValue: { viewer: signal({ id: 7, name: 'me' }) } },
        { provide: AlertController, useValue: { create: async () => alert } },
        { provide: ModalController, useValue: modals },
      ],
    });
    const fixture = TestBed.createComponent(AnimeCardComponent);
    fixture.componentRef.setInput('entry', entry(score));
    fixture.componentRef.setInput('title', 'Bravo');
    fixture.componentRef.setInput('open', open);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    return { card: fixture.componentInstance, element, list, modals, order };
  }

  it('sends Completed first, then asks, then sends the score', async () => {
    const { card, list, modals, order } = setUp();
    await card['plusOne']();
    expect(order).toEqual(['completed', 'question', 'score']);
    expect(modals.create).toHaveBeenCalledWith(
      expect.objectContaining({ component: ScoreSheetComponent, componentProps: { title: 'Bravo' } }),
    );
    expect(list.changeScore).toHaveBeenCalledExactlyOnceWith(1, 8);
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
    expect(list.changeScore).toHaveBeenLastCalledWith(1, 9);
    element.querySelector<HTMLButtonElement>('.clear')!.click();
    expect(list.changeScore).toHaveBeenLastCalledWith(1, 0);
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
