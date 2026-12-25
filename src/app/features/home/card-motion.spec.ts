import { CardMotion, type Gone } from './card-motion';

/** The list as the page draws it: one card under the other, 100 px each, in a window of 768 (jsdom's own). */
describe('CardMotion (B7.4)', () => {
  let animations: {
    element: HTMLElement;
    frames: PropertyIndexedKeyframes;
    options: KeyframeAnimationOptions;
    animation: Animation;
  }[];
  let page: HTMLElement;
  let motion: CardMotion;

  const draw = (animes: number[]) => {
    const list = page.querySelector('.cards')!;
    const old = new Map([...list.children].map((card) => [(card as HTMLElement).dataset['anime'], card]));
    list.replaceChildren(
      ...animes.map((anime) => {
        const card = (old.get(`${anime}`) as HTMLElement) ?? document.createElement('app-anime-card');
        card.dataset['anime'] = `${anime}`;
        card.innerHTML ||= '<button class="to-page"></button>';
        return card;
      }),
    );
  };
  const change = (animes: number[], gone: Gone = 'moved', sameView = true) => {
    animations = [];
    const play = motion.start();
    draw(animes);
    play(sameView, () => gone);
    return animations.map(({ element, frames, options }) => [
      element.dataset['anime'] ?? 'copy',
      (frames['transform'] as string[])?.[0] ?? 'fades',
      Math.round((options.delay ?? 0) / 100) * 100,
    ]);
  };
  const copies = () => page.querySelectorAll('.editor > app-anime-card');

  beforeEach(() => {
    page = document.createElement('div');
    page.innerHTML = '<div class="editor"><div class="cards"></div></div>';
    document.body.append(page);
    motion = new CardMotion(page);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this.parentElement ? [...this.parentElement.children].indexOf(this) * 100 : 0;
      return { top, bottom: top + 100, left: 0, width: 300 } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getBoundingClientRect().top;
    });
    Element.prototype.animate = function (this: HTMLElement, frames, options) {
      const animation = {
        cancel: () => (animation.oncancel as (() => void) | null)?.(),
        playState: 'running',
      } as unknown as Animation;
      animations.push({
        element: this,
        frames: frames as PropertyIndexedKeyframes,
        options: options as KeyframeAnimationOptions,
        animation,
      });
      return animation;
    } as typeof Element.prototype.animate;
    draw([1, 2, 3]);
  });

  afterEach(() => {
    page.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (Element.prototype as Partial<Element>).animate;
  });

  it('slides what has a new place and leaves the rest alone', () => {
    expect(change([1, 3, 2])).toEqual([
      ['3', 'translateY(100px)', 0],
      ['2', 'translateY(-100px)', 0],
    ]);
  });

  it('brings in what is new, and moves nothing that is not on the screen', () => {
    draw([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const moved = change([11, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(moved[0]).toEqual(['11', 'translateY(8px)', 0]);
    // The window shows 7.68 cards: the 8th leaves it, and those under it stay out of sight.
    expect(moved.slice(1).map(([anime]) => anime)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  });

  it('leaves a picture of a card that went to another tab, and the others close the gap at once', () => {
    expect(change([1, 3])).toEqual([
      ['copy', 'fades', 0],
      ['3', 'translateY(100px)', 0],
    ]);
    expect(copies()).toHaveLength(1);
    expect(page.querySelector('.app-check')).toBeNull();
  });

  it('holds the gap of a Completed one while its ✓ shows, and lets another change start at once', () => {
    expect(change([1, 3], 'completed')).toEqual([
      ['copy', 'fades', 400],
      ['3', 'translateY(100px)', 400],
    ]);
    expect(copies()[0].querySelector('.to-page')?.classList.contains('app-check')).toBe(true);
    const cancelled = vi.fn();
    animations[1].animation.cancel = cancelled;
    expect(change([1, 3])).toEqual([]); // "Saving…" is over: no new place, so the gap is held on.
    expect(cancelled).not.toHaveBeenCalled();
    expect(change([3, 1])).toEqual([
      ['3', 'translateY(100px)', 0],
      ['1', 'translateY(-100px)', 0],
    ]);
    expect(cancelled).toHaveBeenCalled();
    expect(copies()).toHaveLength(1);
  });

  it('leaves no picture of a card that a filter hides', () => {
    expect(change([1, 3], 'hidden')).toEqual([['3', 'translateY(100px)', 0]]);
    expect(copies()).toHaveLength(0);
  });

  it('takes nothing over to another tab: no slide, no picture, no gap to wait for', () => {
    change([1, 3], 'completed');
    expect(change([3, 4], 'moved', false)).toEqual([['4', 'translateY(8px)', 0]]);
    expect(copies()).toHaveLength(0);
  });

  it('moves nothing under "reduce motion"', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(change([3, 4])).toEqual([]);
    expect(copies()).toHaveLength(0);
  });
});
