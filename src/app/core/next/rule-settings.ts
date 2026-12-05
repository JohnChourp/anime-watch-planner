/**
 * The version of the suggestion rules (decided at G5, 2026-12-05): raise it with every change to a rule or a weight,
 * so a suggestion can be compared with the ones the earlier version gave.
 */
export const RULESET_VERSION = 5;

/** How much AniList users' average counts next to the user's own taste (TA-4). */
export type AverageScoreWeight = 'off' | 'low' | 'medium';

/** Share of the final value that AniList's average gets; the user's taste gets the rest. */
export const AVERAGE_SCORE_SHARE: Record<AverageScoreWeight, number> = { off: 0, low: 0.1, medium: 0.25 };

/**
 * The configurable rules (RECOMMENDATION-RULES.md, decided at G5). The fixed rules are code, not settings.
 * Each user sets them on the Rules page (task 5.6, RuleSettingsService); without a saved value, DEFAULT_RULE_SETTINGS.
 */
export interface RuleSettings {
  /** IN-3: Watching with 0 episodes is a backlog item, like Planning. */
  backlogIsPlanning: boolean;
  /** TA-2: scores at or below this say more, so they weigh double. */
  lowScoreThreshold: number;
  /** TA-3: titles started, finished or rewatched in the last N months weigh double (the current mood). */
  moodMonths: number;
  /** TA-4 */
  averageScoreWeight: AverageScoreWeight;
  /** FR-1: a franchise is one suggestion, watched whole in order, not one suggestion per season. */
  wholeFranchise: boolean;
  /** FR-3: months after the last finished season before a franchise continues; 0 turns the rule off. */
  sequelGapMonths: number;
  /** CT-1: recaps, and what the user marks as filler, are never suggested or counted (task 5.9). */
  skipRecaps: boolean;
  /** AV-2: a season still airing waits until it ends, unless the user already watches it weekly. */
  waitForReleasing: boolean;
}

/** The operator's defaults; new users get the same (G5, decision 5). */
export const DEFAULT_RULE_SETTINGS: Readonly<RuleSettings> = {
  backlogIsPlanning: true,
  lowScoreThreshold: 7,
  moodMonths: 3,
  averageScoreWeight: 'low',
  wholeFranchise: true,
  sequelGapMonths: 24,
  skipRecaps: true,
  waitForReleasing: true,
};

/**
 * DF-1: an explicit deferral of a franchise; it overrides the 2-year rule both ways. Managed on the "What next" page
 * (task 5.7) and kept after its date passes: its order and skipped pieces still shape the rewatch (decision Γ).
 */
export interface Deferral {
  /** Any anime of the franchise. */
  mediaId: number;
  /** Not suggested before this day (UTC). */
  notBefore: Date;
  /** The user's watch order (media ids). The pieces take the places they had, so a piece it leaves out, or one
   * AniList adds later, keeps AniList's place. */
  order?: readonly number[];
  /** Pieces never put in the plan, such as a recap movie AniList does not mark as one. */
  skip?: readonly number[];
}

/**
 * FB-1 (task 5.8): the user said "Not now" (until a day 30 days on) or "Not interested" (for good, until undone) about
 * a suggestion. It names one piece; the whole franchise it belongs to is held. Kept on the device (decision Ε).
 */
export interface HiddenFranchise {
  mediaId: number;
  choice: 'not-now' | 'not-interested';
  /** "Not now" holds until this day (00:00 UTC); null for "Not interested". */
  until: Date | null;
}
