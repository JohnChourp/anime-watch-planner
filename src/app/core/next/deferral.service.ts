import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

import { ListService } from '../list/list.service';

import type { Deferral } from './rule-settings';

/** Bump when the saved shape changes. */
export const DEFERRALS_VERSION = 1;

/** App-private files with no cloud backup, like the list (G2: no Firebase in the MVP; decision Α of 5.7). */
const DIR = Directory.LibraryNoCloud;
const fileFor = (userId: number) => `deferrals-${userId}.json`;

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
 * The user's deferrals (DF-1, task 5.7), one file per AniList account on the device. They stay after sign-out:
 * there is no other copy of them.
 */
@Injectable({ providedIn: 'root' })
export class DeferralService {
  private readonly list = inject(ListService);
  private readonly loadedFor = signal<number | null>(null);
  private readonly saved = signal<readonly Deferral[]>([]);
  private loading: number | null = null;

  /** The shown list's deferrals; null until they are read, so a held franchise never shows for a moment. */
  readonly deferrals = computed<readonly Deferral[] | null>(() => {
    const userId = this.list.userId();
    if (userId === null) return [];
    return this.loadedFor() === userId ? this.saved() : null;
  });

  constructor() {
    effect(() => {
      const userId = this.list.userId();
      if (userId !== null && userId !== untracked(this.loadedFor)) void this.load(userId);
    });
  }

  /** Adds a deferral, or replaces the ones it names (the franchise's earlier deferrals). */
  async put(deferral: Deferral, replaces: readonly number[] = []): Promise<void> {
    const drop = new Set([deferral.mediaId, ...replaces]);
    await this.write([...this.saved().filter((d) => !drop.has(d.mediaId)), deferral]);
  }

  async remove(mediaIds: readonly number[]): Promise<void> {
    const drop = new Set(mediaIds);
    await this.write(this.saved().filter((d) => !drop.has(d.mediaId)));
  }

  private async load(userId: number): Promise<void> {
    if (this.loading === userId) return;
    this.loading = userId;
    let deferrals: Deferral[] = [];
    try {
      const file = await Filesystem.readFile({ path: fileFor(userId), directory: DIR, encoding: Encoding.UTF8 });
      deferrals = parse(String(file.data));
    } catch {
      // No file yet, or a damaged one: no deferrals.
    }
    if (this.loading !== userId) return;
    this.loading = null;
    this.saved.set(deferrals);
    this.loadedFor.set(userId);
  }

  /** Writes a temporary file, then renames it, so a crash mid-write never leaves half a file. */
  private async write(deferrals: Deferral[]): Promise<void> {
    const userId = this.loadedFor();
    if (userId === null || userId !== this.list.userId()) throw new Error('The list is not loaded.');
    const data: SavedFile = {
      version: DEFERRALS_VERSION,
      deferrals: deferrals.map((d) => ({
        mediaId: d.mediaId,
        notBefore: d.notBefore.toISOString().slice(0, 10),
        order: [...(d.order ?? [])],
        skip: [...(d.skip ?? [])],
      })),
    };
    const path = fileFor(userId);
    const temp = `${path}.tmp`;
    await Filesystem.writeFile({ path: temp, directory: DIR, encoding: Encoding.UTF8, data: JSON.stringify(data) });
    await Filesystem.rename({ from: temp, to: path, directory: DIR, toDirectory: DIR });
    if (this.loadedFor() === userId) this.saved.set(deferrals);
  }
}

/** Only well-formed deferrals count; a damaged one is left out, the rest still hold. */
export function parse(text: string): Deferral[] {
  const value = JSON.parse(text) as Partial<SavedFile>;
  if (value?.version !== DEFERRALS_VERSION || !Array.isArray(value.deferrals)) return [];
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
