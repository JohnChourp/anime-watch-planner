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
 * The user's deferrals (DF-1, task 5.7), one file per AniList account on the device. They stay after sign-out, and
 * the sign-out question says so: there is no other copy of them.
 */
@Injectable({ providedIn: 'root' })
export class DeferralService {
  private readonly list = inject(ListService);
  private readonly loadedFor = signal<number | null>(null);
  private readonly saved = signal<readonly Deferral[]>([]);
  private loading: number | null = null;
  /** The account whose file could not be read: its deferrals are not shown and nothing is written over them. */
  private readonly unreadable = signal<number | null>(null);
  /** One write at a time, each from the latest saved state (review of app PR #18). */
  private writes: Promise<void> = Promise.resolve();

  /** The shown list's deferrals; null until they are read, so a held franchise never shows for a moment. */
  readonly deferrals = computed<readonly Deferral[] | null>(() => {
    const userId = this.list.userId();
    if (userId === null) return [];
    return this.loadedFor() === userId ? this.saved() : null;
  });
  /** The shown account's file exists but could not be read: the page says so. */
  readonly readFailed = computed(() => this.list.userId() !== null && this.unreadable() === this.list.userId());

  constructor() {
    effect(() => {
      const userId = this.list.userId();
      if (userId !== null && userId !== untracked(this.loadedFor)) void this.load(userId);
    });
  }

  /** Adds a deferral, or replaces the ones it names (the franchise's earlier deferrals). */
  put(deferral: Deferral, replaces: readonly number[] = []): Promise<void> {
    const drop = new Set([deferral.mediaId, ...replaces]);
    return this.write((saved) => [...saved.filter((d) => !drop.has(d.mediaId)), deferral]);
  }

  remove(mediaIds: readonly number[]): Promise<void> {
    const drop = new Set(mediaIds);
    return this.write((saved) => saved.filter((d) => !drop.has(d.mediaId)));
  }

  /** Reads an unreadable file again (the page calls it each time it opens). */
  retry(): void {
    const userId = this.list.userId();
    if (userId !== null && this.unreadable() === userId) void this.load(userId);
  }

  /**
   * Only a missing file means "no deferrals". A damaged file is kept aside under another name, so a new deferral
   * never overwrites it. A file that cannot be read now is left alone: nothing is written until it can be.
   */
  private async load(userId: number): Promise<void> {
    if (this.loading === userId) return;
    this.loading = userId;
    let deferrals: Deferral[] = [];
    let unreadable = false;
    const path = fileFor(userId);
    try {
      const { files } = await Filesystem.readdir({ path: '', directory: DIR });
      if (files.some((file) => file.name === path)) {
        const file = await Filesystem.readFile({ path, directory: DIR, encoding: Encoding.UTF8 });
        try {
          deferrals = parse(String(file.data));
        } catch {
          const aside = `deferrals-${userId}.damaged-${Date.now()}.json`;
          await Filesystem.rename({ from: path, to: aside, directory: DIR, toDirectory: DIR });
        }
      }
    } catch {
      unreadable = true;
    }
    if (this.loading !== userId) return;
    this.loading = null;
    this.unreadable.set(unreadable ? userId : null);
    this.saved.set(deferrals);
    this.loadedFor.set(userId);
  }

  private write(change: (saved: readonly Deferral[]) => Deferral[]): Promise<void> {
    const job = this.writes.then(() => this.writeNow(change));
    this.writes = job.catch(() => undefined);
    return job;
  }

  /** Writes a temporary file, then renames it, so a crash mid-write never leaves half a file. */
  private async writeNow(change: (saved: readonly Deferral[]) => Deferral[]): Promise<void> {
    const userId = this.loadedFor();
    if (userId === null || userId !== this.list.userId()) throw new Error('The list is not loaded.');
    if (this.unreadable() === userId) throw new Error('The saved deferrals could not be read.');
    const deferrals = change(this.saved());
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
