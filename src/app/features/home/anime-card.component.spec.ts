import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import type { ListEntry, ListStatus } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';

import { AnimeCardComponent } from './anime-card.component';

/** Decision Γ1: after AniList confirms the last episode, ask before marking the title Completed. */
describe('AnimeCardComponent +1 on the last episode', () => {
  const entry = (status: ListStatus, progress: number): ListEntry =>
    ({
      id: 1,
      status,
      progress,
      media: { id: 101, episodes: 12, title: { romaji: 'Bravo', english: null } },
    }) as ListEntry;

  function setUp(status: ListStatus, { saved = true, role = 'confirm' } = {}) {
    const entries = signal([entry(status, 11)]);
    const list = {
      entries,
      progressEdits: signal(new Map()),
      statusEdits: signal(new Map()),
      shownProgress: (e: ListEntry) => e.progress,
      canSelectStatus: () => true,
      changeProgress: vi.fn(async () => {
        entries.set([entry(status, 12)]);
        return saved;
      }),
      changeStatus: vi.fn(async () => undefined),
    };
    const alert = { present: vi.fn(async () => undefined), onDidDismiss: vi.fn(async () => ({ role })) };
    const alerts = { create: vi.fn(async () => alert) };
    TestBed.configureTestingModule({
      providers: [
        { provide: ListService, useValue: list },
        { provide: AuthService, useValue: { viewer: signal({ id: 7, name: 'me' }) } },
        { provide: AlertController, useValue: alerts },
      ],
    });
    const fixture = TestBed.createComponent(AnimeCardComponent);
    fixture.componentRef.setInput('entry', entry(status, 11));
    fixture.componentRef.setInput('title', 'Bravo');
    fixture.detectChanges();
    return { card: fixture.componentInstance, list, alerts };
  }

  it('asks once AniList confirms 12/12 and marks the title Completed on "Completed"', async () => {
    const { card, list, alerts } = setUp('CURRENT');
    await card['plusOne']();
    expect(list.changeProgress).toHaveBeenCalledWith(1, 12);
    expect(alerts.create).toHaveBeenCalledTimes(1);
    expect(list.changeStatus).toHaveBeenCalledWith(1, 'COMPLETED');
  });

  it('keeps the status on "Not now"', async () => {
    const { card, list, alerts } = setUp('CURRENT', { role: 'cancel' });
    await card['plusOne']();
    expect(alerts.create).toHaveBeenCalledTimes(1);
    expect(list.changeStatus).not.toHaveBeenCalled();
  });

  it('never asks when the last episode was not saved', async () => {
    const { card, list, alerts } = setUp('CURRENT', { saved: false });
    await card['plusOne']();
    expect(alerts.create).not.toHaveBeenCalled();
    expect(list.changeStatus).not.toHaveBeenCalled();
  });

  it('never asks for a rewatch (known limit: the rewatch count is not changed here)', async () => {
    const { card, list, alerts } = setUp('REPEATING');
    await card['plusOne']();
    expect(list.changeProgress).toHaveBeenCalledWith(1, 12);
    expect(alerts.create).not.toHaveBeenCalled();
  });
});
