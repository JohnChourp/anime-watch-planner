import { anilistGate } from './app/core/anilist/anilist-gate';

// Polyfills for running unit tests under jsdom (the default Vitest environment).
// Ionic components such as ion-menu and ion-split-pane query `window.matchMedia`,
// which jsdom does not implement.
if (!window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// A scrollable ion-segment scrolls its chosen button into view; jsdom has no scrolling.
if (!Element.prototype.scrollTo) {
  Element.prototype.scrollTo = () => undefined;
}

// The AniList gate is shared by the whole app: start every test with no wait left over from a 429 in another test.
beforeEach(() => anilistGate.reset());
