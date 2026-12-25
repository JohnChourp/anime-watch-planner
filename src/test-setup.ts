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

// The details page measures its summary (B1.2); jsdom has no layout, so nothing is ever cut there.
window.ResizeObserver ??= class {
  observe = () => undefined;
  unobserve = () => undefined;
  disconnect = () => undefined;
};

// The AniList gate is shared by the whole app: start every test with no wait left over from a 429 in another test.
beforeEach(() => anilistGate.reset());
