import { Directive, effect, ElementRef, inject, input } from '@angular/core';

import { EASE, reducedMotion, SHORT_MS } from './motion';

/** A number that changes: the new one comes in from below when it grew and from above when it fell (B7.4). */
@Directive({ selector: '[appCountMotion]', host: { style: 'display: inline-block' } })
export class CountMotionDirective {
  readonly appCountMotion = input.required<number>();

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let shown: number | undefined;
    effect(() => {
      const count = this.appCountMotion();
      if (shown !== undefined && count !== shown && !reducedMotion()) {
        const from = `translateY(${count > shown ? '' : '-'}60%)`;
        element.animate?.({ opacity: [0, 1], transform: [from, 'none'] }, { duration: SHORT_MS, easing: EASE });
      }
      shown = count;
    });
  }
}
