import { linkedSignal, type WritableSignal } from '@angular/core';

import type { ListEntry, ListStatus } from '../core/list/anilist-list';

/** The changes on their way, as `ListService` keeps them. */
interface Edits {
  statusEdits(): ReadonlyMap<number, { pending: ListStatus | null; undo?: boolean }>;
  progressEdits(): ReadonlyMap<number, { status?: ListStatus }>;
}

/** The entries whose ✓ has been shown, until they have another status: the list behind a page does not show it again. */
const shown = new Set<number>();

/**
 * Whether an entry that has just become "Completed" gets a ✓ (B7.4). Not after "Not now" on the last episode, when AniList
 * can answer "Completed" all the same and the app puts the old status back (4.5), and not when Undo brings it back.
 */
export function celebrates(entry: ListEntry, list: Edits): boolean {
  const edit = list.statusEdits().get(entry.id);
  const asked = edit?.pending ?? list.progressEdits().get(entry.id)?.status ?? 'COMPLETED';
  return entry.status === 'COMPLETED' && asked === 'COMPLETED' && !edit?.undo && !shown.has(entry.id);
}

/**
 * True from the moment AniList holds "Completed" for an anime that had another status, until it is set back: the cover shows
 * a ✓ (`app-check` in `global.scss`) and its end sets it back (B7.4).
 */
export function justCompleted(entry: () => ListEntry | undefined, list: Edits): WritableSignal<boolean> {
  return linkedSignal<ListEntry | undefined, boolean>({
    source: entry,
    // Worked out again at every change of the list, so the same status keeps the answer it had.
    computation: (now, before) => {
      if (now && now.status !== 'COMPLETED') shown.delete(now.id);
      if (before && now?.status === before.source?.status) return before.value;
      const check = !!now && !!before?.source && celebrates(now, list);
      if (check) shown.add(now.id);
      return check;
    },
  });
}
