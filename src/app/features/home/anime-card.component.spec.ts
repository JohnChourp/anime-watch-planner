import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertController, ModalController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import type { ListEntry, ListStatus } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';

import { AnimeCardComponent } from './anime-card.component';

/**
 * Decision Γ1, fixed in task 4.5: on the last episode, ask before anything is sent. AniList marks a title Completed
 * by itself when its progress reaches the last episode, so asking after the write came too late.
 */
describe('AnimeCardComponent +1 on the last episode', () => {
  const entry = (status: ListStatus, progress: number): ListEntry =>
    ({
      id: 1,
      status,
      progress,
      score: 8, // Already scored: the score question is tested in score.spec.ts.
      media: { id: 101, episodes: 12, title: { romaji: 'Bravo', english: null } },
    }) as ListEntry;

  /** `answered` is the status AniList returns for the progress write; by default the one that was sent. */
  function setUp(
    status: ListStatus,
    { saved = true, role = 'confirm', answered = null as ListStatus | null, from = 11 } = {},
  ) {
    const entries = signal([entry(status, from)]);
    const order: string[] = [];
    const list = {
      entries,
      fetchedAt: signal(null),
      progressEdits: signal(new Map()),
      statusEdits: signal(new Map()),
      shownProgress: (e: ListEntry) => e.progress,
      scoreEdits: signal(new Map()),
      shownScore: (e: ListEntry) => e.score,
      canSelectStatus: () => true,
      changeProgress: vi.fn(async (_id: number, progress: number, sent?: ListStatus) => {
        order.push('write');
        entries.set([entry(answered ?? sent ?? status, progress)]);
        return saved;
      }),
      changeStatus: vi.fn(async () => undefined),
    };
    const alert = {
      present: vi.fn(async () => {
        order.push('ask');
      }),
      onDidDismiss: vi.fn(async () => ({ role })),
    };
    const alerts = { create: vi.fn(async () => alert) };
    TestBed.configureTestingModule({
      providers: [
        { provide: ListService, useValue: list },
        { provide: AuthService, useValue: { viewer: signal({ id: 7, name: 'me' }) } },
        { provide: AlertController, useValue: alerts },
        { provide: ModalController, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(AnimeCardComponent);
    fixture.componentRef.setInput('entry', entry(status, from));
    fixture.componentRef.setInput('title', 'Bravo');
    fixture.detectChanges();
    return { card: fixture.componentInstance, list, alerts, order };
  }

  it('asks before the write, and "Completed" sends the episode and Completed in one write', async () => {
    const { card, list, alerts, order } = setUp('CURRENT');
    await card['plusOne']();
    expect(order).toEqual(['ask', 'write']);
    expect(alerts.create).toHaveBeenCalledWith(expect.objectContaining({ backdropDismiss: false }));
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 12, 'COMPLETED', expect.any(Function));
    expect(list.changeStatus).not.toHaveBeenCalled();
  });

  it('"Not now" sends the episode with the status it had, in one write', async () => {
    const { card, list, order } = setUp('PLANNING', { role: 'cancel' });
    await card['plusOne']();
    expect(order).toEqual(['ask', 'write']);
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 12, 'PLANNING', expect.any(Function));
    expect(list.changeStatus).not.toHaveBeenCalled();
  });

  it('asks once for two quick taps on the last episode', async () => {
    const { card, list, alerts } = setUp('CURRENT');
    await Promise.all([card['plusOne'](), card['plusOne']()]);
    expect(alerts.create).toHaveBeenCalledTimes(1);
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 12, 'COMPLETED', expect.any(Function));
  });

  it('"Not now" puts the status back once when AniList still answers Completed', async () => {
    const { card, list } = setUp('PLANNING', { role: 'cancel', answered: 'COMPLETED' });
    await card['plusOne']();
    expect(list.changeStatus).toHaveBeenCalledExactlyOnceWith(1, 'PLANNING', expect.any(Function));
  });

  it('puts nothing back when the last episode was not saved', async () => {
    const { card, list } = setUp('PLANNING', { role: 'cancel', saved: false, answered: 'COMPLETED' });
    await card['plusOne']();
    expect(list.changeStatus).not.toHaveBeenCalled();
  });

  it('never asks before the last episode', async () => {
    const { card, list, alerts } = setUp('CURRENT', { from: 10 });
    await card['plusOne']();
    expect(alerts.create).not.toHaveBeenCalled();
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 11, undefined, expect.any(Function));
  });

  it('never asks for a rewatch (known limit: the rewatch count is not changed here)', async () => {
    const { card, list, alerts } = setUp('REPEATING');
    await card['plusOne']();
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 12, undefined, expect.any(Function));
    expect(alerts.create).not.toHaveBeenCalled();
  });
});

/** B2.1 (ClickUp 1amndjnuf7z): the next episode of a show watched while it airs, from the data on the device. */
describe('AnimeCardComponent next episode', () => {
  const HOUR = 3600_000;
  const NOW = Date.UTC(2026, 11, 8, 10, 0);

  function render(progress: number, airingAt: number, status: ListStatus = 'CURRENT') {
    const value = {
      id: 1,
      status,
      progress,
      updatedAt: Math.floor((NOW - HOUR) / 1000),
      media: {
        id: 101,
        episodes: 12,
        status: 'RELEASING',
        title: { romaji: 'Bravo', english: null },
        nextEpisode: { episode: 8, airingAt: Math.floor(airingAt / 1000) },
      },
    } as ListEntry;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ListService,
          useValue: {
            fetchedAt: signal(NOW - 20 * 24 * HOUR),
            progressEdits: signal(new Map()),
            scoreEdits: signal(new Map()),
            statusEdits: signal(new Map()),
            shownProgress: (e: ListEntry) => e.progress,
            shownScore: (e: ListEntry) => e.score,
          },
        },
        { provide: AuthService, useValue: { viewer: signal({ id: 7, name: 'me' }) } },
        { provide: AlertController, useValue: {} },
        { provide: ModalController, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(AnimeCardComponent);
    fixture.componentRef.setInput('entry', value);
    fixture.componentRef.setInput('title', 'Bravo');
    fixture.componentRef.setInput('now', NOW);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const text = (selector: string) =>
      element.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    return {
      fixture,
      airing: () => text('.airing'),
      progress: () => text('.progress:not(.airing)'),
    };
  }

  it('counts down on the card and follows the clock it is given', () => {
    const { fixture, airing } = render(7, NOW + 2 * 24 * HOUR + 4 * HOUR);
    expect(airing()).toBe('Ep 8 in 2d 4h');
    fixture.componentRef.setInput('now', NOW + 2 * 24 * HOUR + 3 * HOUR);
    fixture.detectChanges();
    expect(airing()).toBe('Ep 8 in 1h');
  });

  it('marks the episodes "New" while an aired one is not watched, apart from the airing line', () => {
    const aired = render(7, NOW - 5 * HOUR);
    expect(aired.airing()).toBe('Ep 8 out');
    expect(aired.progress()).toBe('7 / 12 New');
    TestBed.resetTestingModule();
    // Episode 6 is out, episode 8 is still to come: "New" belongs to the episodes, not to "Ep 8 in …" (review of #22).
    const behind = render(5, NOW + 2 * 24 * HOUR + 4 * HOUR);
    expect(behind.airing()).toBe('Ep 8 in 2d 4h');
    expect(behind.progress()).toBe('5 / 12 New');
    TestBed.resetTestingModule();
    expect(render(7, NOW + HOUR).progress()).toBe('7 / 12');
  });

  it('shows nothing once the aired episode is watched, or on another tab', () => {
    expect(render(8, NOW - 5 * HOUR).airing()).toBeNull();
    TestBed.resetTestingModule();
    expect(render(7, NOW + HOUR, 'PLANNING').airing()).toBeNull();
  });
});
