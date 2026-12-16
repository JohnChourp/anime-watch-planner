import { computed, effect, signal, untracked, type Signal, type WritableSignal } from '@angular/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

/** App-private files with no cloud backup, like the list (G2: no Firebase in the MVP). */
const DIR = Directory.LibraryNoCloud;

export interface AccountFileFormat<T> {
  /** File name stem: the file is `<stem>-<userId>.json`. */
  stem: string;
  empty: T;
  /** Throws on a file that is not of this shape or version, so it is kept aside rather than overwritten. */
  parse(text: string): T;
  serialize(value: T): string;
}

/**
 * One small JSON file per AniList account on the device, for data that has no other copy (deferrals of 5.7, content
 * marks of 5.9, rule settings of 5.6). Only a missing file means "empty". A damaged file is kept aside under another name, so a new save
 * never overwrites it. A file that cannot be read now is left alone, and nothing is written until it can be. Writes
 * run one at a time, each from the latest saved state, through a temporary file and a rename (review of app PR #18).
 * Create it in an injection context: it watches the shown account.
 */
export class AccountFile<T> {
  private readonly loadedFor = signal<number | null>(null);
  private readonly saved: WritableSignal<T>;
  private readonly unreadable = signal<number | null>(null);
  private loading: number | null = null;
  private loadJob: Promise<void> = Promise.resolve();
  private writes: Promise<void> = Promise.resolve();

  /** The shown account's data; null until it is read, so nothing saved ever shows late. */
  readonly value: Signal<T | null>;
  /** The shown account's file exists but could not be read: the page says so. */
  readonly readFailed: Signal<boolean>;

  constructor(
    private readonly userId: Signal<number | null>,
    private readonly format: AccountFileFormat<T>,
  ) {
    this.saved = signal(format.empty);
    this.value = computed(() => {
      const id = userId();
      if (id === null) return format.empty;
      return this.loadedFor() === id ? this.saved() : null;
    });
    this.readFailed = computed(() => userId() !== null && this.unreadable() === userId());
    effect(() => {
      const userId = this.userId();
      if (userId !== null && userId !== untracked(this.loadedFor)) void this.startLoad(userId);
    });
  }

  /** Reads an unreadable file again. */
  retry(): void {
    const userId = this.userId();
    if (userId !== null && this.unreadable() === userId) void this.startLoad(userId);
  }

  /** Settles once the shown account's file has been read, or found unreadable (an export waits for it, B6.1). */
  ready(): Promise<void> {
    const userId = this.userId();
    if (userId === null || this.loadedFor() === userId) return Promise.resolve();
    return this.startLoad(userId);
  }

  /** The shown account's data as its file holds it, for an export (B6.1); null until it is read, or when it cannot be. */
  snapshot(): string | null {
    const userId = this.userId();
    if (userId === null || this.loadedFor() !== userId || this.unreadable() === userId) return null;
    return this.format.serialize(this.saved());
  }

  /**
   * Checks a file's text from an import (B6.1) and returns the write that puts it in place of the saved data. It
   * throws at once on a file that is not of this shape or version, so an import can check every file before it
   * writes any.
   */
  check(text: string): () => Promise<void> {
    const value = this.format.parse(text);
    return () => this.write(() => value);
  }

  write(change: (saved: T) => T): Promise<void> {
    const job = this.writes.then(() => this.writeNow(change));
    this.writes = job.catch(() => undefined);
    return job;
  }

  /**
   * Drops what is in memory, once the write or read on its way has ended, so deleted data (6.2) is neither shown nor
   * saved again. Nothing can be written until the file is read again: `ready()`, or the next time an account is shown.
   */
  async forget(): Promise<void> {
    await this.writes;
    await this.loadJob;
    this.loading = null;
    this.loadedFor.set(null);
    this.unreadable.set(null);
    this.saved.set(this.format.empty);
  }

  private fileFor(userId: number): string {
    return `${this.format.stem}-${userId}.json`;
  }

  private startLoad(userId: number): Promise<void> {
    if (this.loading !== userId) this.loadJob = this.load(userId);
    return this.loadJob;
  }

  private async load(userId: number): Promise<void> {
    if (this.loading === userId) return;
    this.loading = userId;
    let value = this.format.empty;
    let unreadable = false;
    const path = this.fileFor(userId);
    try {
      const { files } = await Filesystem.readdir({ path: '', directory: DIR });
      if (files.some((file) => file.name === path)) {
        const file = await Filesystem.readFile({ path, directory: DIR, encoding: Encoding.UTF8 });
        try {
          value = this.format.parse(String(file.data));
        } catch {
          const aside = `${this.format.stem}-${userId}.damaged-${Date.now()}.json`;
          await Filesystem.rename({ from: path, to: aside, directory: DIR, toDirectory: DIR });
        }
      }
    } catch {
      unreadable = true;
    }
    if (this.loading !== userId) return;
    this.loading = null;
    this.unreadable.set(unreadable ? userId : null);
    this.saved.set(value);
    this.loadedFor.set(userId);
  }

  private async writeNow(change: (saved: T) => T): Promise<void> {
    const userId = this.loadedFor();
    if (userId === null || userId !== this.userId()) throw new Error('The list is not loaded.');
    if (this.unreadable() === userId) throw new Error('The saved file could not be read.');
    const value = change(this.saved());
    const path = this.fileFor(userId);
    const temp = `${path}.tmp`;
    await Filesystem.writeFile({
      path: temp,
      directory: DIR,
      encoding: Encoding.UTF8,
      data: this.format.serialize(value),
    });
    await Filesystem.rename({ from: temp, to: path, directory: DIR, toDirectory: DIR });
    if (this.loadedFor() === userId) this.saved.set(value);
  }
}
