import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

import { AuthPlatform } from '../auth/auth-platform';
import { AuthService } from '../auth/auth.service';
import { DEMO_VIEWER, isDemo } from '../demo/demo-session';
import { LIST_ORDER_STEM, ListViewService } from '../list/list-view.service';
import { ListService } from '../list/list.service';
import type { AccountFile } from '../next/account-file';
import { ContentMarksService } from '../next/content-marks.service';
import { DeferralService } from '../next/deferral.service';
import { FeedbackService } from '../next/feedback.service';
import { RuleSettingsService } from '../next/rule-settings.service';

/** Bump when the export file's shape changes; an older app refuses a newer file. */
export const EXPORT_VERSION = 1;
/** A real export is well under 1 MB (at most 1000 log presses): a bigger file is refused unread (review 3 of #27). */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const APP = 'anime-watch-planner';
/** App-private files with no cloud backup, where the account files live. */
const DIR = Directory.LibraryNoCloud;

/** The four files of an account, in the order an import writes them (B6.1). */
const KEYS = ['deferrals', 'content-marks', 'rule-settings', 'feedback'] as const;
type FileKey = (typeof KEYS)[number];
/** Every account's files, with their temporary and damaged ones, and the copies an import kept (6.2). */
const OUR_FILE = new RegExp(`^(?:${KEYS.join('|')}|${LIST_ORDER_STEM}|before-import)-`);
/** The demo's own among them (6.4 Β). */
const DEMO_FILE = new RegExp(`${OUR_FILE.source}${DEMO_VIEWER.id}[-.]`);
/** The exported files left in the app's cache folder. */
const EXPORTED_FILE = /^anime-planner-\d{4}-\d{2}-\d{2}\.json$/;

/**
 * The export file: each account file as it is saved on the phone, under its name. It never holds the AniList
 * token, nor the list itself, which AniList keeps (its terms forbid a backup of it).
 */
export interface ExportFile {
  app: typeof APP;
  exportVersion: number;
  exportedAt: string;
  anilistUserId: number;
  files: Record<FileKey, unknown>;
}

/** A reason the page shows as it is: nothing was changed. */
export class DataProblem extends Error {}

const NOT_SIGNED_IN = 'Load your list on the List page first: your data is saved with your AniList account.';
const NOT_READY =
  'Some of your data on this phone could not be read, so nothing was changed. Open this page again to try again.';
const NOT_OURS = 'This is not a file exported by Anime Planner. Nothing was changed.';
const NEWER = 'This file is from a newer version of the app. Update the app, then try again. Nothing was changed.';
const OTHER_ACCOUNT = 'This file is from another AniList account. Nothing was changed.';
const NOT_SAVED = 'Could not save on this phone, so nothing was changed. Try again.';
const ROLLED_BACK = 'The import did not finish, so your data was put back as it was. Try again.';
const DAMAGED = 'Part of this file could not be read: it may be damaged. Nothing was changed.';
const NOT_DELETED = 'Not everything could be deleted, and you are still signed in. Try again.';
const LIST_LEFT =
  'You are signed out, but the saved list could not be deleted. The app tries again the next time it opens.';

/**
 * Export and import of the data that lives only on this phone (B6.1, ClickUp `1amndjnuf8q`): deferrals, content
 * marks, rule settings and the "Not for me" answers of the shown AniList account. Free and with no server (G2): the
 * file leaves the phone only through the share sheet, where the user sends it. An import is from the same account
 * only (decision Β), replaces what is here (decision Α), and first keeps what was here in a copy on the phone.
 */
@Injectable({ providedIn: 'root' })
export class AppDataService {
  private readonly list = inject(ListService);
  private readonly auth = inject(AuthService);
  private readonly authPlatform = inject(AuthPlatform);
  private readonly files: Record<FileKey, AccountFile<unknown>> = {
    deferrals: inject(DeferralService).file as AccountFile<unknown>,
    'content-marks': inject(ContentMarksService).file as AccountFile<unknown>,
    'rule-settings': inject(RuleSettingsService).file as AccountFile<unknown>,
    feedback: inject(FeedbackService).file as AccountFile<unknown>,
  };
  /** The order of each tab (B1.3): deleted with the rest, but not in an export, which holds what has no other copy. */
  private readonly listOrder = inject(ListViewService).file;

  /** Reads again any file that could not be read (the page calls it each time it opens). */
  retry(): void {
    for (const key of KEYS) this.files[key].retry();
  }

  /** Waits until every file of the shown account has been read, or found unreadable (review 1 of #27). */
  private async whenRead(): Promise<void> {
    await Promise.all(KEYS.map((key) => this.files[key].ready()));
  }

  /** The export file's text; throws a DataProblem while a file is not read. */
  exportText(now = new Date()): string {
    const userId = this.list.userId();
    if (userId === null) throw new DataProblem(NOT_SIGNED_IN);
    const files = {} as Record<FileKey, unknown>;
    for (const key of KEYS) {
      const text = this.files[key].snapshot();
      if (text === null) throw new DataProblem(NOT_READY);
      files[key] = JSON.parse(text);
    }
    const file: ExportFile = {
      app: APP,
      exportVersion: EXPORT_VERSION,
      exportedAt: now.toISOString(),
      anilistUserId: userId,
      files,
    };
    return JSON.stringify(file, null, 2);
  }

  /** `anime-planner-YYYY-MM-DD.json`, a UTC day. */
  fileName(now = new Date()): string {
    return `anime-planner-${now.toISOString().slice(0, 10)}.json`;
  }

  /** Writes the export file and opens the share sheet; in a browser it downloads the file. */
  async export(now = new Date()): Promise<void> {
    await this.whenRead();
    const text = this.exportText(now);
    const name = this.fileName(now);
    if (!Capacitor.isNativePlatform()) {
      download(name, text);
      return;
    }
    const { uri } = await Filesystem.writeFile({
      path: name,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      data: text,
    });
    try {
      await Share.share({ title: name, files: [uri] });
    } catch (error) {
      // Closing the share sheet is not an error.
      if (!/cancel/i.test(String((error as Error)?.message ?? error))) throw error;
    }
  }

  /**
   * Checks the whole file before it writes anything, keeps what is here now in a copy on the phone
   * (`before-import-<userId>-<time>.json`, in the export file's shape; the first and the newest are kept), then puts each file
   * in place. If a write fails, the files already written are put back from that copy (review 1 of #27).
   */
  async import(text: string, now = new Date()): Promise<void> {
    const userId = this.list.userId();
    if (userId === null) throw new DataProblem(NOT_SIGNED_IN);
    const file = readExportFile(text);
    if (file.anilistUserId !== userId) throw new DataProblem(OTHER_ACCOUNT);
    const writes = KEYS.map((key) => {
      try {
        return this.files[key].check(JSON.stringify(file.files[key]));
      } catch {
        throw new DataProblem(DAMAGED);
      }
    });
    await this.whenRead();
    const before = this.exportText(now);
    const copy = `before-import-${userId}-${now.getTime()}.json`;
    try {
      await Filesystem.writeFile({ path: copy, directory: DIR, encoding: Encoding.UTF8, data: before });
    } catch {
      throw new DataProblem(NOT_SAVED);
    }
    await this.dropOlderCopies(userId, copy);
    const undo = KEYS.map((key) =>
      this.files[key].check(JSON.stringify((JSON.parse(before) as ExportFile).files[key])),
    );
    let written = 0;
    try {
      for (const write of writes) {
        await write();
        written++;
      }
    } catch (error) {
      try {
        for (const put of undo.slice(0, written + 1)) await put();
      } catch {
        // Not all could be put back: the page says that the copy holds what was here before.
        throw error;
      }
      throw new DataProblem(ROLLED_BACK);
    }
  }

  /**
   * "Delete data on this phone" (6.2): everything the app saved here, of every AniList account, and the sign-in. The
   * files go first, while a failure can still be tried again from the page; then the sign-out and the saved list.
   * Throws a DataProblem when something is left. Not deleted: the list on AniList, files the user sent elsewhere, and
   * the cover images in the web view's own cache. In the demo only the demo's own files go (6.4 Β): those of the
   * accounts used on this phone have no other copy.
   */
  async deleteAll(): Promise<void> {
    const demo = isDemo(this.list.userId());
    await this.forgetAll();
    try {
      await this.deleteFiles(DIR, demo ? DEMO_FILE : OUR_FILE);
      // In a browser an export is a download, so there is nothing in the cache.
      if (!demo && Capacitor.isNativePlatform()) await this.deleteFiles(Directory.Cache, EXPORTED_FILE);
    } catch {
      await Promise.all([this.whenRead(), this.listOrder.ready()]); // Shows what is still here.
      throw new DataProblem(NOT_DELETED);
    }
    await this.auth.signOut();
    await this.authPlatform.deletePending().catch(() => undefined); // Holds no account data.
    const signOutProblem = this.auth.message();
    try {
      await this.list.deleteSaved();
    } catch {
      throw new DataProblem(LIST_LEFT);
    }
    if (signOutProblem) throw new DataProblem(signOutProblem);
  }

  /** Opens the demo (6.4 Β) as new: what an earlier demo saved on this phone goes first. */
  async startDemo(): Promise<void> {
    await this.forgetAll();
    await this.deleteFiles(DIR, DEMO_FILE).catch(() => undefined); // Made-up data: a leftover does no harm.
    this.auth.startDemo();
  }

  private async forgetAll(): Promise<void> {
    await Promise.all([...KEYS.map((key) => this.files[key].forget()), this.listOrder.forget()]);
  }

  private async deleteFiles(directory: Directory, ours: RegExp): Promise<void> {
    const { files } = await Filesystem.readdir({ path: '', directory });
    for (const { name } of files) {
      if (ours.test(name)) await Filesystem.deleteFile({ path: name, directory });
    }
  }

  /**
   * Keeps two copies of the account: the first one, from before any import, and this import's; the ones between
   * are deleted, best effort (review 2 of #27).
   */
  private async dropOlderCopies(userId: number, keep: string): Promise<void> {
    try {
      const { files } = await Filesystem.readdir({ path: '', directory: DIR });
      const pattern = new RegExp(`^before-import-${userId}-(\\d+)\\.json$`);
      const older = files
        .map(({ name }) => ({ name, time: Number(pattern.exec(name)?.[1]) }))
        .filter(({ name, time }) => name !== keep && Number.isFinite(time))
        .sort((a, b) => a.time - b.time);
      for (const { name } of older.slice(1)) await Filesystem.deleteFile({ path: name, directory: DIR });
    } catch {
      // An old copy left behind does no harm.
    }
  }
}

/** Refuses a file too big to be an export before it is read, so a video picked by mistake is never loaded. */
export function checkImportSize(bytes: number): void {
  if (bytes > MAX_IMPORT_BYTES) throw new DataProblem(NOT_OURS);
}

/** The export file of this app and version, with all four files; else a DataProblem. */
export function readExportFile(text: string): ExportFile {
  checkImportSize(text.length);
  let value: Partial<ExportFile> | null;
  try {
    value = JSON.parse(text) as Partial<ExportFile> | null;
  } catch {
    throw new DataProblem(NOT_OURS);
  }
  if (value?.app !== APP || !Number.isSafeInteger(value.exportVersion)) throw new DataProblem(NOT_OURS);
  if ((value.exportVersion as number) > EXPORT_VERSION) throw new DataProblem(NEWER);
  const files = value.files;
  if (
    value.exportVersion !== EXPORT_VERSION ||
    !Number.isSafeInteger(value.anilistUserId) ||
    !files ||
    typeof files !== 'object' ||
    KEYS.some((key) => !(key in files))
  ) {
    throw new DataProblem(NOT_OURS);
  }
  return value as ExportFile;
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers start the download later: the address stays valid a while (review 1 of #27).
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
