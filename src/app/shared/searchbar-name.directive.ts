import { afterNextRender, Directive, ElementRef, inject } from '@angular/core';

/**
 * Gives the field inside an `ion-searchbar` the searchbar's own `aria-label` (B7.3). Ionic names only the search region
 * with it and always calls the field "search text", so a screen reader in the field never says what it searches.
 */
@Directive({ selector: '[appSearchbarName]' })
export class SearchbarNameDirective {
  constructor() {
    const searchbar = inject<ElementRef<HTMLIonSearchbarElement>>(ElementRef).nativeElement;
    afterNextRender(async () => {
      const field = await searchbar.getInputElement();
      field.setAttribute('aria-label', searchbar.getAttribute('aria-label') ?? '');
    });
  }
}
