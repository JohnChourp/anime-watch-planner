import { linkedSignal, type WritableSignal } from '@angular/core';

import type { ListStatus } from '../core/list/anilist-list';

/**
 * True from the moment AniList holds "Completed" for an anime that had another status, until it is set back: the cover shows
 * a ✓ (`app-check` in `global.scss`) and its end sets it back (B7.4).
 */
export function justCompleted(status: () => ListStatus | undefined): WritableSignal<boolean> {
  return linkedSignal<ListStatus | undefined, boolean>({
    source: status,
    computation: (now, before) => now === 'COMPLETED' && !!before?.source && before.source !== now,
  });
}
