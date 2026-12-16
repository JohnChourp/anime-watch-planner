import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

import { ListService } from '../list/list.service';
import type { AccountFile } from '../next/account-file';
import { ContentMarksService } from '../next/content-marks.service';
import { DeferralService } from '../next/deferral.service';
import { FeedbackService } from '../next/feedback.service';
import { RuleSettingsService } from '../next/rule-settings.service';

/** Bump when the export file's shape changes; an older app refuses a newer file. */
export const EXPORT_VERSION = 1;
const APP = 'anime-watch-planner';

/** The four files of an account, in the order an import writes them (B6.1). */
const KEYS = ['deferrals', 'content-marks', 'rule-settings', 'feedback'] as const;
type FileKey = (typeof KEYS)[number];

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
const NOT_READY = 'Some of your data on this phone could not be read yet, so nothing was changed. Try again.';
const NOT_OURS = 'This is not a file exported by Anime Planner. Nothing was changed.';
const NEWER = 'This file is from a newer version of the app. Update the app, then try again. Nothing was changed.';
const OTHER_ACCOUNT = 'This file is from another AniList account. Nothing was changed.';
const NOT_SAVED = 'Could not save on this phone, so nothing was changed. Try again.';
const DAMAGED = 'Part of this file could not be read: it may be damaged. Nothing was changed.';

/**
 * Export and import of the data that lives only on this phone (B6.1, ClickUp `1amndjnuf8q`): deferrals, content
 * marks, rule settings and the "Not for me" answers of the shown AniList account. Free and with no server (G2): the
 * file leaves the phone only through the share sheet, where the user sends it. An import is from the same account
 * only (decision Β), replaces what is here (decision Α), and first keeps what was here in a copy on the phone.
 */
@Injectable({ providedIn: 'root' })
export class AppDataService {
  private readonly list = inject(ListService);
  private readonly files: Record<FileKey, AccountFile<unknown>> = {
    deferrals: inject(DeferralService).file as AccountFile<unknown>,
    'content-marks': inject(ContentMarksService).file as AccountFile<unknown>,
    'rule-settings': inject(RuleSettingsService).file as AccountFile<unknown>,
    feedback: inject(FeedbackService).file as AccountFile<unknown>,
  };

  /** Reads again any file that could not be read (the page calls it each time it opens). */
  retry(): void {
    for (const key of KEYS) this.files[key].retry();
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
   * (`before-import-<userId>-<time>.json`, in the export file's shape), then puts each file in place.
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
    const before = this.exportText(now);
    try {
      await Filesystem.writeFile({
        path: `before-import-${userId}-${now.getTime()}.json`,
        directory: Directory.LibraryNoCloud,
        encoding: Encoding.UTF8,
        data: before,
      });
    } catch {
      throw new DataProblem(NOT_SAVED);
    }
    // A write that fails here throws as it is: the page says that the copy holds what was here before.
    for (const write of writes) await write();
  }
}

/** The export file of this app and version, with all four files; else a DataProblem. */
export function readExportFile(text: string): ExportFile {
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
  setTimeout(() => URL.revokeObjectURL(url));
}
