import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertController } from '@ionic/angular';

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
      progressEdits: signal(new Map()),
      statusEdits: signal(new Map()),
      shownProgress: (e: ListEntry) => e.progress,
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
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 12, 'COMPLETED');
    expect(list.changeStatus).not.toHaveBeenCalled();
  });

  it('"Not now" sends the episode with the status it had, in one write', async () => {
    const { card, list, order } = setUp('PLANNING', { role: 'cancel' });
    await card['plusOne']();
    expect(order).toEqual(['ask', 'write']);
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 12, 'PLANNING');
    expect(list.changeStatus).not.toHaveBeenCalled();
  });

  it('asks once for two quick taps on the last episode', async () => {
    const { card, list, alerts } = setUp('CURRENT');
    await Promise.all([card['plusOne'](), card['plusOne']()]);
    expect(alerts.create).toHaveBeenCalledTimes(1);
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 12, 'COMPLETED');
  });

  it('"Not now" puts the status back once when AniList still answers Completed', async () => {
    const { card, list } = setUp('PLANNING', { role: 'cancel', answered: 'COMPLETED' });
    await card['plusOne']();
    expect(list.changeStatus).toHaveBeenCalledExactlyOnceWith(1, 'PLANNING');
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
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 11);
  });

  it('never asks for a rewatch (known limit: the rewatch count is not changed here)', async () => {
    const { card, list, alerts } = setUp('REPEATING');
    await card['plusOne']();
    expect(list.changeProgress).toHaveBeenCalledExactlyOnceWith(1, 12);
    expect(alerts.create).not.toHaveBeenCalled();
  });
});
