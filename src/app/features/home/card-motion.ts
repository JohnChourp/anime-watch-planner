import { EASE, MEDIUM_MS, reducedMotion, SHORT_MS } from '../../shared/motion';

/** What moves when the list changes: the cards, the texts of a franchise, and what stands under the list. */
const MOVING = 'app-anime-card[data-anime], .cards h3, .cards .left, .cards .missing, .cards .empty, .editor ~ *';
/** How long a card that went to Completed stays in its place, with a ✓ on its cover, before the others close the gap. */
const CHECK_MS = 400;

/** Why a card is gone: its anime has another status now, or it is there and only hidden, as by a filter. */
export type Gone = 'completed' | 'moved' | 'hidden';

/** Where everything stands. An anime is the same one in a new card, as after a change of the order; a text is itself. */
type Places = Map<string | Element, { element: HTMLElement; rect: DOMRect }>;

/**
 * The movements of the list page (B7.4). Cards never jump: they slide from where the user saw them to their new place, a new
 * one comes in, and one that left the tab fades where it stood. Only what is on the screen moves. Nothing waits for a
 * movement: a card takes a tap where it is seen, and the next change starts from there.
 */
export class CardMotion {
  private running: Animation[] = [];
  /** The copies of the cards that left. A new change lets them end, a new view does not. */
  private leaving: Animation[] = [];
  /** Where all of it stands on the page when nothing moves. */
  private layout = '';
  /** The text each card had when its height was measured. */
  private readonly measured = new WeakMap<HTMLElement, string | null>();

  constructor(private readonly page: HTMLElement) {
    // Whatever changes a card, also off the screen or while another page is open, and before it is drawn. It ends with the page.
    const changes = new MutationObserver(() => this.knowHeights());
    changes.observe(page, { subtree: true, childList: true, characterData: true });
  }

  /** Reads the places before the page changes. What it gives back plays the change, once the page has changed. */
  start(): (sameView: boolean, gone: (anime: number) => Gone) => void {
    const before = this.places();
    return (sameView, gone) => {
      // Nothing has a new place, as when a note is only worded anew: what is on its way goes on, a gap held for a ✓ too.
      const layout = this.layoutNow();
      if (sameView && layout === this.layout) return;
      this.layout = layout;
      for (const animation of this.running.splice(0)) animation.cancel();
      if (!sameView) for (const animation of this.leaving.splice(0)) animation.cancel();
      if (reducedMotion()) return;
      let delay = 0;
      const now = this.places();
      for (const [anime, { element, rect }] of sameView ? before : []) {
        if (typeof anime !== 'string' || now.has(anime) || !onScreen(rect)) continue;
        const why = gone(Number(anime));
        if (why === 'hidden') continue;
        if (why === 'completed') delay = CHECK_MS;
        this.fade(element, rect, why === 'completed');
      }
      for (const [key, { element, rect }] of now) {
        const old = before.get(key)?.rect;
        if (!old || !isDrawn(old)) {
          if (onScreen(rect)) this.run(element, { opacity: [0, 1], transform: ['translateY(8px)', 'none'] }, delay);
        } else if (sameView && old.top !== rect.top && (onScreen(old) || onScreen(rect))) {
          this.run(element, { transform: [`translateY(${old.top - rect.top}px)`, 'none'] }, delay);
        }
      }
    };
  }

  /**
   * Once a card has been laid out its height is known, and off the screen it needs no more than that (`home.page.scss`).
   * A card with another text, as one that was closed, is laid out and measured again.
   */
  knowHeights(): void {
    const cards = [...this.page.querySelectorAll<HTMLElement>('.cards app-anime-card')]
      .map((card) => ({ card, text: card.textContent }))
      .filter(({ card, text }) => !card.classList.contains('known') || this.measured.get(card) !== text);
    for (const { card } of cards) card.classList.remove('known');
    // Without the border, which the browser adds to it.
    const heights = cards.map(
      ({ card }) => card.getBoundingClientRect().height - (card.offsetHeight - card.clientHeight),
    );
    cards.forEach(({ card, text }, i) => {
      if (heights[i] <= 0) return; // The page is not on the screen.
      // Without `auto`: the browser would keep the height it remembers, also after the card was closed.
      card.style.setProperty('contain-intrinsic-height', `${heights[i]}px`);
      card.classList.add('known');
      this.measured.set(card, text);
    });
  }

  /** The phone was turned, so the cards have other heights: all are laid out once more. */
  forgetHeights(): void {
    this.page.querySelectorAll('.known').forEach((card) => card.classList.remove('known'));
    requestAnimationFrame(() => this.knowHeights());
  }

  private moving(): HTMLElement[] {
    return [...this.page.querySelectorAll<HTMLElement>(MOVING)];
  }

  /** `offsetTop` leaves out a movement that is on its way. */
  private layoutNow(): string {
    return this.moving()
      .map((element) => `${element.dataset['anime'] ?? ''}:${element.offsetTop}`)
      .join();
  }

  private places(): Places {
    return new Map(
      this.moving().map((element) => [
        element.dataset['anime'] ?? element,
        { element, rect: element.getBoundingClientRect() },
      ]),
    );
  }

  private run(element: HTMLElement, frames: PropertyIndexedKeyframes, delay: number): void {
    this.running.push(element.animate(frames, { duration: MEDIUM_MS, easing: EASE, delay, fill: 'backwards' }));
  }

  /** A copy of the card that left, where it stood. It takes no tap, and a screen reader does not see it. */
  private fade(card: HTMLElement, { top, left, width }: DOMRect, completed: boolean): void {
    const list = this.page.querySelector('.editor');
    if (!list) return;
    const corner = list.getBoundingClientRect();
    const copy = card.cloneNode(true) as HTMLElement;
    delete copy.dataset['anime'];
    copy.inert = true;
    Object.assign(copy.style, {
      position: 'absolute',
      top: `${top - corner.top}px`,
      left: `${left - corner.left}px`,
      width: `${width}px`,
    });
    // It was drawn before AniList answered: "Saving…" is over, and only its room stays.
    copy.querySelectorAll<HTMLElement>('.card-note').forEach((note) => (note.style.visibility = 'hidden'));
    if (completed) copy.querySelector('.to-page')?.classList.add('app-check');
    list.prepend(copy);
    const fading = copy.animate({ opacity: [1, 0] }, { duration: SHORT_MS, delay: completed ? CHECK_MS : 0 });
    fading.onfinish = fading.oncancel = () => copy.remove();
    this.leaving = [...this.leaving.filter(({ playState }) => playState !== 'finished'), fading];
  }
}

/** A page that is not on the screen has no size. */
const isDrawn = ({ width }: DOMRect) => width > 0;

const onScreen = (rect: DOMRect) => isDrawn(rect) && rect.bottom > 0 && rect.top < window.innerHeight;
