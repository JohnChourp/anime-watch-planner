import { linkedSignal, type WritableSignal } from '@angular/core';

import type { ListEntry, ListStatus } from '../core/list/anilist-list';

/** The changes on their way, as `ListService` keeps them. */
interface Edits {
  statusEdits(): ReadonlyMap<number, { pending: ListStatus | null }>;
  progressEdits(): ReadonlyMap<number, { status?: ListStatus }>;
}

/**
 * The status AniList holds. After "Not now" on the last episode AniList can answer "Completed" all the same, and the app puts
 * the old status back (4.5): until it has, this is the old one, or the card would celebrate what the user said no to.
 */
export function heldStatus({ id, status }: ListEntry, list: Edits): ListStatus {
  if (status !== 'COMPLETED') return status;
  return list.statusEdits().get(id)?.pending ?? list.progressEdits().get(id)?.status ?? status;
}

/**
 * True from the moment AniList holds "Completed" for an anime that had another status, until it is set back: the cover shows
 * a ✓ (`app-check` in `global.scss`) and its end sets it back (B7.4).
 */
export function justCompleted(status: () => ListStatus | undefined): WritableSignal<boolean> {
  return linkedSignal<ListStatus | undefined, boolean>({
    source: status,
    // Worked out again at every change of the list, so the same status keeps the answer it had.
    computation: (now, before) =>
      before && now === before.source ? before.value : now === 'COMPLETED' && !!before?.source,
  });
}
