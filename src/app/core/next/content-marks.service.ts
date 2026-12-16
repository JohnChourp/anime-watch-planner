import { Injectable, inject } from '@angular/core';

import type { ContentRole } from '../list/franchise';
import { ListService } from '../list/list.service';

import { AccountFile } from './account-file';

/** Bump when the saved shape changes. */
export const MARKS_VERSION = 1;

/** What the user says a piece is (task 5.9, decision Γ); it beats AniList everywhere. */
export type ContentMark = Exclude<ContentRole, 'uncertain'>;
export const CONTENT_MARKS: readonly ContentMark[] = ['main', 'side', 'recap', 'filler'];

export type ContentMarks = ReadonlyMap<number, ContentMark>;

interface SavedFile {
  version: number;
  marks: { mediaId: number; mark: ContentMark }[];
}

/**
 * The user's content marks, one file per AniList account on the device (`content-marks-<userId>.json`), with the
 * same safety as deferrals. They stay after sign-out: there is no other copy of them.
 */
@Injectable({ providedIn: 'root' })
export class ContentMarksService {
  /** Also read and written whole by an export and import (B6.1). */
  readonly file = new AccountFile<ContentMarks>(inject(ListService).userId, {
    stem: 'content-marks',
    empty: new Map(),
    parse: parseMarks,
    serialize: (marks) =>
      JSON.stringify({
        version: MARKS_VERSION,
        marks: [...marks].map(([mediaId, mark]) => ({ mediaId, mark })),
      } satisfies SavedFile),
  });

  /** The shown list's marks; null until they are read. */
  readonly marks = this.file.value;
  readonly readFailed = this.file.readFailed;

  /** Marks a piece, or with null gives it back to AniList. */
  set(mediaId: number, mark: ContentMark | null): Promise<void> {
    return this.file.write((saved) => {
      const next = new Map(saved);
      if (mark) next.set(mediaId, mark);
      else next.delete(mediaId);
      return next;
    });
  }

  retry(): void {
    this.file.retry();
  }
}

/** Only well-formed marks count; a file of another version or shape throws, so it is kept aside. */
export function parseMarks(text: string): ContentMarks {
  const value = JSON.parse(text) as Partial<SavedFile>;
  if (value?.version !== MARKS_VERSION || !Array.isArray(value.marks)) {
    throw new Error('Not a content marks file of this version.');
  }
  const marks = new Map<number, ContentMark>();
  for (const m of value.marks) {
    if (Number.isSafeInteger(m?.mediaId) && CONTENT_MARKS.includes(m?.mark)) marks.set(m.mediaId, m.mark);
  }
  return marks;
}
