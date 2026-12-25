import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertController, IonContent, ModalController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import type { ListEntry, ListStatus } from '../../core/list/anilist-list';
import { ListService, type OnSaved } from '../../core/list/list.service';
import { UndoService } from '../../shared/undo.service';

import { AnimeCardComponent } from './anime-card.component';
import { StatusSheetComponent } from './status-sheet.component';
import { SwipeRowComponent } from './swipe-row.component';

/** The touches that a browser test cannot send. The rest is in `e2e/swipe.spec.ts`, with a real browser's touches. */
describe('SwipeRowComponent (B1.5)', () => {
  @Component({
    imports: [IonContent, SwipeRowComponent],
    template: `<ion-content>
      @if (shown()) {
        <app-swipe-row (right)="swipes.push('right')" (left)="swipes.push('left')"><p>Alpha</p></app-swipe-row>
      }
    </ion-content>`,
  })
  class HostComponent {
    readonly shown = signal(true);
    readonly swipes: string[] = [];
  }

  async function setUp() {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const row = element.querySelector<HTMLElement>('app-swipe-row')!;
    Object.defineProperty(row, 'offsetWidth', { value: 300 });
    const finger = row.querySelector('p')!;
    const touch = (type: string, x: number, { down = 0, lifted = 0 } = {}) =>
      finger.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), {
          changedTouches: [{ clientX: x, clientY: 20 }, ...Array(lifted).fill({})],
          targetTouches: Array(down).fill({}),
        }),
      );
    const behind = () => {
      fixture.detectChanges();
      return element.querySelector('.behind span')?.textContent ?? null;
    };
    const content = element.querySelector<HTMLIonContentElement>('ion-content')!;
    return { fixture, host: fixture.componentInstance, content, touch, behind };
  }

  it('counts the finger, not the moves that the browser sent: one long move is a whole swipe', async () => {
    const { host, touch } = await setUp();
    touch('touchstart', 50);
    touch('touchmove', 205);
    touch('touchend', 205);
    expect(host.swipes).toEqual(['right']);
    touch('touchstart', 250);
    touch('touchmove', 95);
    touch('touchend', 95);
    expect(host.swipes).toEqual(['right', 'left']);
  });

  it('counts from half the row, and not before', async () => {
    const { host, touch } = await setUp();
    touch('touchstart', 50);
    touch('touchmove', 199);
    touch('touchend', 199);
    expect(host.swipes).toEqual([]);
    touch('touchstart', 50);
    touch('touchmove', 200);
    touch('touchend', 200);
    expect(host.swipes).toEqual(['right']);
  });

  it('does nothing with two fingers on the same spot, whichever lifts first', async () => {
    const { host, touch } = await setUp();
    for (const second of [{ down: 1 }, { lifted: 1 }]) {
      touch('touchstart', 50);
      touch('touchmove', 70);
      touch('touchend', 260, second);
      expect(host.swipes).toEqual([]);
    }
  });

  it('leaves no label behind the row when nothing has to move back', async () => {
    const { touch, behind } = await setUp();
    touch('touchstart', 50);
    touch('touchmove', 70);
    touch('touchmove', 90);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(behind()).toBe('+1');
    touch('touchend', 90);
    expect(behind()).toBeNull();
  });

  it('gives the scrolling of the page back also when the card goes away under the finger', async () => {
    const { fixture, host, content, touch } = await setUp();
    touch('touchstart', 50);
    touch('touchmove', 90);
    expect(content.scrollY).toBe(false);
    host.shown.set(false);
    fixture.detectChanges();
    expect(content.scrollY).toBe(true);
  });
});

/** The sheet after a swipe to the left (B1.5, decision Β1). */
describe('The statuses after a swipe', () => {
  const entry = (status: ListStatus, score = 0) =>
    ({ id: 1, status, progress: 5, score, media: { id: 101, episodes: 12, title: {} } }) as ListEntry;

  function setUp(
    answer: { data?: unknown; role: string },
    { status = 'CURRENT' as ListStatus, unconfirmed = false } = {},
  ) {
    const entries = signal([entry(status)]);
    const list = {
      entries,
      fetchedAt: signal(null),
      progressEdits: signal(new Map()),
      statusEdits: signal(new Map<number, { pending: ListStatus | null; message: string }>()),
      scoreEdits: signal(new Map()),
      shownProgress: (e: ListEntry) => e.progress,
      shownScore: (e: ListEntry) => e.score,
      canSelectStatus: (e: ListEntry, to: ListStatus) => to !== e.status || unconfirmed,
      changeStatus: vi.fn(async (_id: number, to: ListStatus, onSaved: OnSaved) => {
        const before = entries()[0];
        entries.set([entry(to)]);
        onSaved({ before, after: entries()[0], sent: 'status' });
      }),
      changeScore: vi.fn(async () => true),
    };
    const answers = [answer, { role: 'score', data: 9 }];
    const modals = {
      create: vi.fn(async (_options: object) => ({
        present: async () => undefined,
        onDidDismiss: async () => answers.shift(),
      })),
      dismiss: vi.fn(async () => true),
    };
    // Only what the card gives it counts here; the message has tests of its own.
    const undo = {
      track: vi.fn(async (_title: string, change: (onSaved: OnSaved) => Promise<unknown>) => change(vi.fn())),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: ListService, useValue: list },
        { provide: AuthService, useValue: { viewer: signal({ id: 7, name: 'me' }) } },
        { provide: AlertController, useValue: {} },
        { provide: ModalController, useValue: modals },
        { provide: UndoService, useValue: undo },
      ],
    });
    const fixture = TestBed.createComponent(AnimeCardComponent);
    fixture.componentRef.setInput('entry', entries()[0]);
    fixture.componentRef.setInput('title', 'Bravo');
    fixture.detectChanges();
    return { card: fixture.componentInstance, fixture, list, modals, undo };
  }

  it('one change goes through Undo, with the score that "Completed" asks for', async () => {
    const { card, list, modals, undo } = setUp({ role: 'status', data: 'COMPLETED' });
    await card['openStatuses']();
    expect(undo.track).toHaveBeenCalledTimes(1);
    expect(list.changeStatus).toHaveBeenCalledExactlyOnceWith(1, 'COMPLETED', expect.any(Function));
    expect(modals.create).toHaveBeenCalledTimes(2);
    expect(list.changeScore).toHaveBeenCalledExactlyOnceWith(1, 9, expect.any(Function));
  });

  it('closing it, or the status it has already, changes nothing and leaves the Undo on the screen', async () => {
    for (const answer of [{ role: 'backdrop' }, { role: 'cancel', data: null }, { role: 'status', data: 'CURRENT' }]) {
      const { card, list, undo } = setUp(answer);
      await card['openStatuses']();
      expect(undo.track).not.toHaveBeenCalled();
      expect(list.changeStatus).not.toHaveBeenCalled();
      TestBed.resetTestingModule();
    }
  });

  it('sends the status it has again when the last change was not confirmed', async () => {
    const { card, list } = setUp({ role: 'status', data: 'CURRENT' }, { unconfirmed: true });
    await card['openStatuses']();
    expect(list.changeStatus).toHaveBeenCalledExactlyOnceWith(1, 'CURRENT', expect.any(Function));
  });

  it('opens one sheet for two quick swipes', async () => {
    const { card, modals } = setUp({ role: 'cancel' });
    await Promise.all([card['openStatuses'](), card['openStatuses']()]);
    expect(modals.create).toHaveBeenCalledTimes(1);
  });

  it('marks the status on its way, and a closed card says that it is being saved', () => {
    const { fixture, list } = setUp({ role: 'cancel' });
    list.statusEdits.set(new Map([[1, { pending: 'PAUSED', message: 'Saving to AniList…' }]]));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.card-note')?.textContent).toContain('Saving');
    const sheet = TestBed.createComponent(StatusSheetComponent);
    sheet.componentRef.setInput('id', 1);
    sheet.detectChanges();
    const marked = (sheet.nativeElement as HTMLElement).querySelectorAll('[aria-pressed="true"]');
    expect([...marked].map((button) => button.textContent?.trim())).toEqual(['Paused']);
  });
});
