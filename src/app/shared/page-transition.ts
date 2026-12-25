import { createAnimation, iosTransitionAnimation, mdTransitionAnimation, type AnimationBuilder } from '@ionic/angular';

/** Over the two pages, which Ionic puts at 99 to 101 while they change. */
const OVER_PAGES = '102';

/**
 * How a page opens and closes: the phone's own transition, and with it the cover of an anime, from its card to its own page
 * and back (B7.4). One copy of the cover flies while the two in place are hidden. It is part of Ionic's animation, so Back
 * and the swipe from the edge on iOS move it too. A card that is not on the screen, or not in the list any more, gets the
 * plain transition. Under "reduce motion" Ionic does not ask for one at all (`main.ts`).
 */
export const pageTransition: AnimationBuilder = (outlet: HTMLElement, opts) => {
  const page = (opts.mode === 'ios' ? iosTransitionAnimation : mdTransitionAnimation)(outlet, opts);
  const pages: HTMLElement[] = [opts.leavingEl, opts.enteringEl];
  const anime = pages.map((el) => el.querySelector<HTMLElement>('article[data-anime]')?.dataset['anime']).find(Boolean);
  const covers = pages.map((el) => el.querySelector<HTMLElement>(`[data-anime="${anime}"] .cover`));
  const [from, to] = covers.map((cover) => cover?.getBoundingClientRect());
  if (!from || !to || !onScreen(from) || !onScreen(to)) return page;

  // The larger one is copied, so the cover is sharp all the way.
  const [large, place] = from.width > to.width ? [covers[0]!, from] : [covers[1]!, to];
  const copy = large.cloneNode() as HTMLElement;
  Object.assign(copy.style, {
    position: 'absolute',
    left: `${place.x}px`,
    top: `${place.y}px`,
    transformOrigin: '0 0',
    zIndex: OVER_PAGES,
    pointerEvents: 'none',
  });
  outlet.append(copy);
  const at = ({ x, y, width }: DOMRect) =>
    `translate(${x - place.x}px, ${y - place.y}px) scale(${width / place.width})`;
  return page
    .addAnimation([
      createAnimation().addElement(copy).fromTo('transform', at(from), at(to)),
      // From 0 to 0 and not a style: an Ionic animation with nothing to animate ends at once, and would show them again.
      createAnimation()
        .addElement(covers as HTMLElement[])
        .fromTo('opacity', 0, 0),
    ])
    .onFinish(() => copy.remove());
};

/** A page that is not drawn has no width. */
function onScreen({ width, top, bottom }: DOMRect): boolean {
  return width > 0 && bottom > 0 && top < window.innerHeight;
}
