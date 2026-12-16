import { Injectable, inject } from '@angular/core';

import { ListService } from '../list/list.service';

import { AccountFile } from './account-file';
import type { Deferral } from './rule-settings';

/** Bump when the saved shape changes. */
export const DEFERRALS_VERSION = 1;

interface SavedDeferral {
  mediaId: number;
  /** YYYY-MM-DD, a UTC day. */
  notBefore: string;
  order: number[];
  skip: number[];
}

interface SavedFile {
  version: number;
  deferrals: SavedDeferral[];
}

/**
 * The user's deferrals (DF-1, task 5.7), one file per AniList account on the device (`deferrals-<userId>.json`).
 * They stay after sign-out, and the sign-out question says so: there is no other copy of them.
 */
@Injectable({ providedIn: 'root' })
export class DeferralService {
  /** Also read and written whole by an export and import (B6.1). */
  readonly file = new AccountFile<readonly Deferral[]>(inject(ListService).userId, {
    stem: 'deferrals',
    empty: [],
    parse,
    serialize: (deferrals) =>
      JSON.stringify({
        version: DEFERRALS_VERSION,
        deferrals: deferrals.map((d) => ({
          mediaId: d.mediaId,
          notBefore: d.notBefore.toISOString().slice(0, 10),
          order: [...(d.order ?? [])],
          skip: [...(d.skip ?? [])],
        })),
      } satisfies SavedFile),
  });

  /** The shown list's deferrals; null until they are read, so a held franchise never shows for a moment. */
  readonly deferrals = this.file.value;
  readonly readFailed = this.file.readFailed;

  /** Adds a deferral, or replaces the ones it names (the franchise's earlier deferrals). */
  put(deferral: Deferral, replaces: readonly number[] = []): Promise<void> {
    const drop = new Set([deferral.mediaId, ...replaces]);
    return this.file.write((saved) => [...saved.filter((d) => !drop.has(d.mediaId)), deferral]);
  }

  remove(mediaIds: readonly number[]): Promise<void> {
    const drop = new Set(mediaIds);
    return this.file.write((saved) => saved.filter((d) => !drop.has(d.mediaId)));
  }

  /** Reads an unreadable file again (the page calls it each time it opens). */
  retry(): void {
    this.file.retry();
  }
}

/**
 * Only well-formed deferrals count; a damaged one is left out, the rest still hold. A file that is not a deferrals
 * file of this version throws, so it is kept aside rather than overwritten.
 */
export function parse(text: string): Deferral[] {
  const value = JSON.parse(text) as Partial<SavedFile>;
  if (value?.version !== DEFERRALS_VERSION || !Array.isArray(value.deferrals)) {
    throw new Error('Not a deferrals file of this version.');
  }
  const ids = (list: unknown) => Array.isArray(list) && list.every((id) => Number.isSafeInteger(id));
  return value.deferrals.flatMap((d) => {
    const day = typeof d?.notBefore === 'string' ? fromDay(d.notBefore) : null;
    if (!Number.isSafeInteger(d?.mediaId) || !day || !ids(d.order) || !ids(d.skip)) return [];
    return [{ mediaId: d.mediaId, notBefore: day, order: d.order, skip: d.skip }];
  });
}

/** 'YYYY-MM-DD' as that day at 00:00 UTC, or null. */
export function fromDay(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}
