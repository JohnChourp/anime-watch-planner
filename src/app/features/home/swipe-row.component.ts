import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { createGesture, type GestureDetail } from '@ionic/angular';

/** How far the finger goes before it is a swipe and not a tap, in px. */
const SLOP = 10;
/** A browser can still make a click of a short swipe, this long after it at the most, in ms. */
const LATE_CLICK_MS = 400;

/**
 * The top row of a card, which can be swiped (B1.5): `right` is +1 and `left` opens the statuses. A swipe counts when the
 * finger, as it lifts, is at least half the row's width from where it went down; a shorter one does nothing. The finger
 * is measured, not the row. What a swipe does, a button does too.
 *
 * Not Ionic's `ion-item-sliding`: it counts sooner, stays open, and takes no new swipe for 0.6 s after it closes.
 */
@Component({
  selector: 'app-swipe-row',
  templateUrl: 'swipe-row.component.html',
  styleUrls: ['swipe-row.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SwipeRowComponent {
  /** False while +1 is off: the row does not move to the right. */
  readonly canRight = input(true);
  readonly right = output();
  readonly left = output();

  /** Where the row has moved to, so which label shows behind it. */
  protected readonly side = signal<'right' | 'left' | null>(null);
  /** Whether the swipe counts if the finger lifts now. */
  protected readonly counts = signal(false);
  private readonly row = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly front = viewChild.required<ElementRef<HTMLElement>>('front');
  /** The page, which must not scroll under a swipe. */
  private content: HTMLIonContentElement | null = null;
  /** Where the finger went down. Ionic's own start is where it saw a swipe, a little later. */
  private from = 0;
  /** How far the finger has to be for the swipe to count, in px. */
  private enough = 0;
  private rightOff = false;
  private endedAt = -Infinity;

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const gesture = createGesture({
        el: this.row,
        gestureName: 'card-swipe',
        gesturePriority: 100,
        threshold: SLOP,
        canStart: (detail) => this.canStart(detail),
        onStart: () => this.start(),
        onMove: (detail) => this.move(detail),
        onEnd: (detail) => this.end(detail),
      });
      gesture.enable();
      // A swipe is never also a tap, wherever on the card it starts.
      this.row.addEventListener('click', (event) => this.stopLateClick(event), { capture: true });
      destroyed.onDestroy(() => {
        gesture.destroy();
        this.release();
      });
    });
  }

  private canStart({ startX, event }: GestureDetail): boolean {
    this.endedAt = -Infinity;
    this.from = startX;
    // The +1 button is at the right end, with no room for a swipe to the right: that one does nothing.
    this.rightOff = !this.canRight() || !!(event.target as Element).closest('.step');
    return true;
  }

  private start(): void {
    this.content = this.row.closest('ion-content');
    if (this.content) this.content.scrollY = false;
    this.enough = this.row.offsetWidth / 2;
    this.front().nativeElement.classList.add('held');
  }

  private move({ currentX }: GestureDetail): void {
    const finger = currentX - this.from;
    const side = finger < 0 ? 'left' : this.rightOff ? null : 'right';
    // The row starts from its place, so it stays a little behind the finger.
    const x = side ? Math.sign(finger) * Math.max(0, Math.abs(finger) - SLOP) : 0;
    this.front().nativeElement.style.transform = `translateX(${x}px)`;
    this.side.set(x ? side : null);
    this.counts.set(!!x && Math.abs(finger) >= this.enough);
  }

  private end(detail: GestureDetail): void {
    this.move(detail);
    const { type, targetTouches, changedTouches } = detail.event as TouchEvent;
    // Not when the phone took the touch over, as Android's Back gesture does, nor with a second finger on the same spot:
    // then the place may be the other finger's.
    const alone = !targetTouches?.length && !(changedTouches?.length > 1);
    const side = this.counts() && alone && type !== 'touchcancel' ? this.side() : null;
    this.endedAt = performance.now();
    this.release();
    if (!side) return;
    // As a tap on a button does: the search field would get the focus, and the keyboard, back after the sheet. Not while
    // the finger moves: the page changes its height when the keyboard closes.
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (side === 'right') this.right.emit();
    else this.left.emit();
  }

  /** The row goes back to its place. */
  private release(): void {
    if (this.content) this.content.scrollY = true;
    this.content = null;
    const front = this.front().nativeElement;
    front.classList.remove('held');
    front.style.transform = '';
    // Moved and let go within one frame, it has no way back to show, and `transitionend` would not come.
    if (!front.getAnimations?.().length) this.side.set(null);
  }

  /** The row is back in its place, so the label behind it can go. Its buttons have transitions of their own. */
  protected settled({ target }: Event): void {
    const front = this.front().nativeElement;
    if (target === front && !front.classList.contains('held')) this.side.set(null);
  }

  private stopLateClick(event: Event): void {
    if (performance.now() - this.endedAt > LATE_CLICK_MS) return;
    event.preventDefault();
    event.stopPropagation();
  }
}
