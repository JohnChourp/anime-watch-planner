import { afterNextRender, Directive, ElementRef, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';

/** Long enough for TalkBack to reach a window's title before the page behind it is hidden from screen readers. */
const REACHED_MS = 1000;

/**
 * The role of a window (B7.3). TalkBack 17 reads everything inside a "dialog" in one go when it opens; in a "group" it says
 * the title and the window's name. On iOS and the web a window stays a "dialog", as Ionic makes it.
 */
export const windowRole = (platform = Capacitor.getPlatform()): 'group' | 'dialog' =>
  platform === 'android' ? 'group' : 'dialog';

/**
 * The title of a page or window: a screen reader goes there when it opens (B7.3). TalkBack loses its place when the item it
 * is on disappears; it then starts at the frame around everything and says "banner, main" or "Unlabelled". So the title
 * has to take the focus while the button that was pressed is still there.
 */
@Directive({ selector: '[appScreenTitle]', host: { role: 'heading', 'aria-level': '1', tabindex: '-1' } })
export class ScreenTitleDirective {
  constructor() {
    const title = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      const modal = title.closest('ion-modal');
      const screen = modal ?? title.closest('.ion-page');
      // A field of this page or window that is already in use keeps the focus: taking it would lose what is being typed.
      const focus = () => {
        if (!screen?.contains(document.activeElement)) title.focus({ preventScroll: true });
      };
      if (!modal) {
        screen?.addEventListener('ionViewWillEnter', focus);
        return;
      }
      // Ionic hides the page behind a window as soon as the window starts to open. Here it stays until the title is reached.
      const page = document.querySelector('ion-router-outlet');
      let hide: ReturnType<typeof setTimeout>;
      const on = (event: string, run: () => void) => modal.addEventListener(event, run, { once: true });
      on('willPresent', () => queueMicrotask(() => page?.removeAttribute('aria-hidden')));
      on('didPresent', () => {
        focus();
        hide = setTimeout(() => page?.setAttribute('aria-hidden', 'true'), REACHED_MS);
      });
      on('willDismiss', () => clearTimeout(hide));
    });
  }
}
