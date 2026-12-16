import { Injectable, computed, inject } from '@angular/core';

import { ListService } from '../list/list.service';

import { AccountFile } from './account-file';
import { fromDay } from './deferral.service';
import type { Suggestion } from './recommend';
import { RULESET_VERSION, type HiddenFranchise } from './rule-settings';

/** Bump when the saved shape changes. */
export const FEEDBACK_VERSION = 1;
/** "Not now" holds a franchise this many days (task 5.8, decision Β). */
export const NOT_NOW_DAYS = 30;
/** The log keeps the newest presses; older ones are dropped. */
export const FEEDBACK_LOG_LIMIT = 1000;

export type FeedbackChoice = 'not-now' | 'not-interested' | 'already-watched' | 'undo';
/** Where the suggestion was on the page: the main pick, a mood alternative, or More suggestions. */
export type FeedbackPlace = 'main' | 'binge' | 'short' | 'new' | 'more';

/** What the suggestion was when it was pressed (B3.4, decision Β1). Optional: presses saved before B6.1 have none,
 * and an undo has none. FEEDBACK_VERSION stays 1, so files saved before them still read. */
export interface FeedbackKind {
  kind?: Suggestion['kind'];
  unlockedBy?: NonNullable<Suggestion['unlockedBy']>;
  /** The user had own values on the Rules page. */
  ownSettings?: boolean;
}

/** One press, kept so later rule versions can be compared with what the user said (decision Ε). */
export interface FeedbackLogEntry extends FeedbackKind {
  /** ISO time of the press. */
  at: string;
  mediaId: number;
  choice: FeedbackChoice;
  place: FeedbackPlace | null;
  /** Place in the rules' order, 1 = best; null when the suggestion was not in it ("Not now" ones). */
  rank: number | null;
  rulesetVersion: number;
}

export interface FeedbackState {
  hidden: readonly HiddenFranchise[];
  log: readonly FeedbackLogEntry[];
}

export interface FeedbackWhere extends FeedbackKind {
  place: FeedbackPlace | null;
  rank: number | null;
}

const CHOICES: readonly FeedbackChoice[] = ['not-now', 'not-interested', 'already-watched', 'undo'];
const PLACES: readonly FeedbackPlace[] = ['main', 'binge', 'short', 'new', 'more'];
const KINDS: readonly NonNullable<FeedbackKind['kind']>[] = ['new', 'continue', 'rewatch'];
const UNLOCKED_BY: readonly NonNullable<FeedbackKind['unlockedBy']>[] = ['deferral', 'sequel-gap'];
const EMPTY: FeedbackState = { hidden: [], log: [] };

/**
 * The feedback buttons of "What next" (FB-1, task 5.8): what the user hides and a log of every press, one file per
 * AniList account on the device (`feedback-<userId>.json`, decision Ε), with the same safety as deferrals. The rules
 * never change by themselves from it: a person reads the log and raises the rule-set version.
 */
@Injectable({ providedIn: 'root' })
export class FeedbackService {
  /** Also read and written whole by an export and import (B6.1). */
  readonly file = new AccountFile<FeedbackState>(inject(ListService).userId, {
    stem: 'feedback',
    empty: EMPTY,
    parse,
    serialize,
  });

  /** The shown list's hidden franchises; null until they are read, so a hidden one never shows for a moment. */
  readonly hidden = computed(() => this.file.value()?.hidden ?? null);
  readonly log = computed(() => this.file.value()?.log ?? null);
  readonly readFailed = this.file.readFailed;

  /** "Not now" or "Not interested" on a piece; it replaces earlier feedback on the franchise's pieces. */
  hide(
    choice: HiddenFranchise['choice'],
    mediaId: number,
    franchise: readonly number[],
    where: FeedbackWhere,
    now = new Date(),
  ): Promise<void> {
    const drop = new Set([mediaId, ...franchise]);
    const until = choice === 'not-now' ? notNowUntil(now) : null;
    return this.file.write((saved) => ({
      hidden: [...live(saved.hidden, now).filter((h) => !drop.has(h.mediaId)), { mediaId, choice, until }],
      log: logged(saved.log, entry(now, mediaId, choice, where)),
    }));
  }

  /** Suggests the franchise again. */
  undo(mediaId: number, franchise: readonly number[], now = new Date()): Promise<void> {
    const drop = new Set([mediaId, ...franchise]);
    return this.file.write((saved) => ({
      hidden: live(saved.hidden, now).filter((h) => !drop.has(h.mediaId)),
      log: logged(saved.log, entry(now, mediaId, 'undo', { place: null, rank: null })),
    }));
  }

  /** "Already watched": AniList holds the change; only the press is logged here. */
  watched(mediaId: number, where: FeedbackWhere, now = new Date()): Promise<void> {
    return this.file.write((saved) => ({
      hidden: live(saved.hidden, now),
      log: logged(saved.log, entry(now, mediaId, 'already-watched', where)),
    }));
  }

  /** Reads an unreadable file again (the page calls it each time it opens). */
  retry(): void {
    this.file.retry();
  }
}

/** The UTC day NOT_NOW_DAYS after today, at 00:00. */
export function notNowUntil(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + NOT_NOW_DAYS));
}

/** Drops a "Not now" whose day has passed, so the file does not keep dead items (review of #21). */
function live(hidden: readonly HiddenFranchise[], now: Date): HiddenFranchise[] {
  return hidden.filter((h) => !h.until || now < h.until);
}

function entry(now: Date, mediaId: number, choice: FeedbackChoice, where: FeedbackWhere): FeedbackLogEntry {
  return { at: now.toISOString(), mediaId, choice, ...where, rulesetVersion: RULESET_VERSION };
}

function logged(log: readonly FeedbackLogEntry[], next: FeedbackLogEntry): FeedbackLogEntry[] {
  return [...log, next].slice(-FEEDBACK_LOG_LIMIT);
}

export function serialize(state: FeedbackState): string {
  return JSON.stringify({
    version: FEEDBACK_VERSION,
    hidden: state.hidden.map((h) => ({
      mediaId: h.mediaId,
      choice: h.choice,
      until: h.until ? h.until.toISOString().slice(0, 10) : null,
    })),
    log: state.log,
  });
}

/**
 * Only well-formed items count; a damaged one is left out, the rest still hold. A file that is not a feedback file of
 * this version throws, so it is kept aside rather than overwritten.
 */
export function parse(text: string): FeedbackState {
  const value = JSON.parse(text) as { version?: unknown; hidden?: unknown; log?: unknown };
  if (value?.version !== FEEDBACK_VERSION || !Array.isArray(value.hidden) || !Array.isArray(value.log)) {
    throw new Error('Not a feedback file of this version.');
  }
  const hidden = (value.hidden as Record<string, unknown>[]).flatMap((h): HiddenFranchise[] => {
    if (!Number.isSafeInteger(h?.['mediaId'])) return [];
    const mediaId = h['mediaId'] as number;
    if (h['choice'] === 'not-interested') return [{ mediaId, choice: 'not-interested', until: null }];
    const until = h['choice'] === 'not-now' && typeof h['until'] === 'string' ? fromDay(h['until']) : null;
    return until ? [{ mediaId, choice: 'not-now', until }] : [];
  });
  const log = (value.log as Record<string, unknown>[]).flatMap((e): FeedbackLogEntry[] => {
    const ok =
      typeof e?.['at'] === 'string' &&
      Number.isSafeInteger(e['mediaId']) &&
      CHOICES.includes(e['choice'] as FeedbackChoice) &&
      (e['place'] === null || PLACES.includes(e['place'] as FeedbackPlace)) &&
      (e['rank'] === null || Number.isSafeInteger(e['rank'])) &&
      Number.isSafeInteger(e['rulesetVersion']);
    if (!ok) return [];
    const { at, mediaId, choice, place, rank, rulesetVersion } = e as unknown as FeedbackLogEntry;
    // B3.4: kept when well formed, so a save never drops them; a wrong one is left out, the press still counts.
    const extra: FeedbackKind = {};
    if (KINDS.includes(e['kind'] as Suggestion['kind'])) extra.kind = e['kind'] as Suggestion['kind'];
    if (UNLOCKED_BY.includes(e['unlockedBy'] as never))
      extra.unlockedBy = e['unlockedBy'] as FeedbackKind['unlockedBy'];
    if (typeof e['ownSettings'] === 'boolean') extra.ownSettings = e['ownSettings'];
    return [{ at, mediaId, choice, place, rank, rulesetVersion, ...extra }];
  });
  return { hidden, log };
}
