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
  /** When the others may close the gap of a card that shows its ✓. */
  private gapFrom = 0;

  constructor(private readonly page: HTMLElement) {}

  /** Reads the places before the page changes. What it gives back plays the change, once the page has changed. */
  start(): (sameView: boolean, gone: (anime: number) => Gone) => void {
    const before = this.places();
    return (sameView, gone) => {
      for (const animation of this.running.splice(0)) animation.cancel();
      if (!sameView) {
        for (const animation of this.leaving.splice(0)) animation.cancel();
        this.gapFrom = 0;
      }
      if (reducedMotion()) return;
      const now = this.places();
      for (const [anime, { element, rect }] of sameView ? before : []) {
        if (typeof anime !== 'string' || now.has(anime) || !onScreen(rect)) continue;
        const why = gone(Number(anime));
        if (why === 'hidden') continue;
        if (why === 'completed') this.gapFrom = performance.now() + CHECK_MS;
        this.fade(element, rect, why === 'completed');
      }
      const delay = Math.max(0, this.gapFrom - performance.now());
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

  private places(): Places {
    const elements = [...this.page.querySelectorAll<HTMLElement>(MOVING)];
    return new Map(
      elements.map((element) => [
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
