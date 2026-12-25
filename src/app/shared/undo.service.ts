import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { AlertController, createAnimation, ToastController, type Animation } from '@ionic/angular';

import type { EntryValues, ListEntry } from '../core/list/anilist-list';
import { ListService, type OnSaved } from '../core/list/list.service';
import { changeLabel, sameValues, valuesBefore, type SavedWrite } from '../core/list/undo-values';

/** How long the message stays (B1.6). */
export const UNDO_MS = 5000;
/** Between the message and the card it stands above, in px. */
const GAP = 8;

interface TrackOptions {
  /** The episode count the card showed before a tap on +1 or −1. */
  from?: number;
  /** The card that was tapped. */
  card?: HTMLElement;
  /** Runs once the change is taken back. */
  undone?: () => Promise<unknown>;
}

interface Offer {
  after: ListEntry;
  old: Partial<EntryValues>;
  toast: HTMLIonToastElement;
  /** What had the focus when the message came. */
  pressed: Element | null;
}

/**
 * "Episode 9 → 10 · Undo" (B1.6): the way back from the last change of the list, for about five seconds after AniList has
 * saved it. The message closes at the next change, also one made elsewhere that a refresh brings.
 */
@Injectable({ providedIn: 'root' })
export class UndoService {
  private readonly list = inject(ListService);
  private readonly toasts = inject(ToastController);
  private readonly alerts = inject(AlertController);
  /** Counts the changes asked for. Only the last one can be taken back. */
  private changes = 0;
  /** What the message on the screen takes back. */
  private readonly offer = signal<Offer | null>(null);
  /** Ends when the last message has left the screen, so there are never two. */
  private gone: Promise<unknown> = Promise.resolve();

  constructor() {
    effect(() => {
      const offer = this.offer();
      if (!offer) return;
      const entry = this.list.entries()?.find(({ id }) => id === offer.after.id);
      const edits = [this.list.statusEdits(), this.list.progressEdits(), this.list.scoreEdits(), this.list.addEdits()];
      const newChange = edits.some((map) => [...map.values()].some(({ pending }) => pending !== null));
      if (newChange || !entry || !sameValues(entry, offer.after)) untracked(() => this.close());
    });
  }

  /**
   * Runs one change the user asked for, and offers Undo once all of it is saved. `change` gives the function it gets to
   * each write it makes: a "Completed" and the score after it are one change. A change that failed offers nothing.
   */
  async track(
    title: string,
    change: (onSaved: OnSaved) => Promise<unknown>,
    { from, card, undone }: TrackOptions = {},
  ): Promise<void> {
    this.close();
    const turn = ++this.changes;
    const writes: SavedWrite[] = [];
    await change((write) => writes.push(write));
    // Between two writes of one change a refresh may have brought other values: those are not ours to take back.
    const apart = writes.some(({ before }, i) => i > 0 && !sameValues(writes[i - 1].after, before));
    const old = writes.length && !apart ? valuesBefore(writes, from) : null;
    if (!old) return;
    await this.gone;
    if (turn !== this.changes) return;
    const last = writes[writes.length - 1];
    const pressed = document.activeElement;
    const toast = await this.toasts.create({
      header: title,
      message: changeLabel(last, old),
      duration: UNDO_MS,
      position: 'bottom',
      color: 'dark',
      cssClass: 'undo',
      animated: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      enterAnimation: (element: HTMLElement, { bottom }: { bottom: string }) => comeIn(element, bottom, card),
      leaveAnimation: goAway,
      buttons: [{ text: 'Undo', handler: () => this.takeBack(offer, title, { card, undone }) }],
    });
    // Android's Back button closes the last overlay of the page, and this one has nothing to close: windows come after it.
    toast.parentElement?.prepend(toast);
    const offer: Offer = { after: last.after, old, toast, pressed };
    if (turn !== this.changes) {
      toast.remove();
      return;
    }
    this.offer.set(offer);
    this.gone = toast.onDidDismiss().then(() => this.offer.update((shown) => (shown === offer ? null : shown)));
    await toast.present();
  }

  private close(): void {
    const offer = this.offer();
    this.offer.set(null);
    void offer?.toast.dismiss();
  }

  private takeBack(offer: Offer, title: string, { card, undone }: TrackOptions): void {
    if (this.offer() !== offer) return; // It is closing already: a newer change was asked for.
    this.offer.set(null);
    // The button goes away with the message, and a screen reader would lose its place (B7.3). A field stays closed.
    if (offer.pressed instanceof HTMLButtonElement) offer.pressed.focus({ preventScroll: true });
    void this.list.restore(offer.after, offer.old).then(async ({ done, problem }) => {
      if (done) await undone?.();
      if (!problem) return;
      // The card says it too, but with another status it is in another tab, and the user may have left or scrolled away.
      if (!offer.old.status && card && onScreen(card)) return;
      const alert = await this.alerts.create({ header: title, message: problem, buttons: ['OK'] });
      await alert.present();
    });
  }
}

/** A card that is not drawn has no height, at the top of the screen. */
function onScreen(card: HTMLElement): boolean {
  const { top, bottom } = card.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
}

/**
 * Up into its place in 250 ms, as the app's other parts come in; Ionic's own takes 400, over the app's 150 to 300. Its
 * place is the bottom of the screen. Where it would cover the +1 or −1 of the card that was tapped, it stands above that
 * card: the next quick tap would land on it, on "Undo" even.
 */
function comeIn(toast: HTMLElement, bottom: string, card?: HTMLElement): Animation {
  const wrapper = wrapperOf(toast);
  const move = (to: string) => (wrapper.style.transform = `translateY(${to})`);
  move(bottom);
  const { top, height } = wrapper.getBoundingClientRect();
  // An open card goes along to its new tab, where it can stand far below the screen: then it covers nothing.
  const covers = [...(card?.querySelectorAll('.step') ?? [])]
    .map((step) => step.getBoundingClientRect())
    .some((step) => step.bottom > top && step.top < window.innerHeight);
  const cardTop = card?.getBoundingClientRect().top ?? 0;
  let place = bottom;
  if (covers && cardTop > 2 * height) {
    place = `${cardTop - GAP - window.innerHeight}px`;
    move(place);
  }
  return createAnimation()
    .addElement(wrapper)
    .duration(250)
    .easing('cubic-bezier(0.2, 0.8, 0.2, 1)')
    .fromTo('transform', `translateY(calc(${place} + 8px))`, `translateY(${place})`)
    .fromTo('opacity', '0.01', '1');
}

/** Away where it stands. Ionic's own on iOS starts from the bottom of the screen. */
function goAway(toast: HTMLElement): Animation {
  return createAnimation().addElement(wrapperOf(toast)).duration(150).fromTo('opacity', '1', '0');
}

function wrapperOf(toast: HTMLElement): HTMLElement {
  return toast.shadowRoot!.querySelector<HTMLElement>('.toast-wrapper')!;
}
