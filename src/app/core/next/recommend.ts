import type { ListEntry } from '../list/anilist-list';
import { groupFranchises, type ContentRole, type Franchise, type FranchiseItem } from '../list/franchise';

import {
  AVERAGE_SCORE_SHARE,
  RULESET_VERSION,
  type Deferral,
  type HiddenFranchise,
  type RuleSettings,
} from './rule-settings';
import { addMonths, analyseTaste, tasteFit, toDate, type TasteMatch, type TasteProfile } from './taste';

/** One piece of a suggestion's watch plan, in order (FR-6). */
export interface PlanPiece {
  mediaId: number;
  title: FranchiseItem['title'];
  format: string | null;
  /** null when AniList does not know it yet. */
  episodes: number | null;
  /** Watched before: part of the rewatch from the start (FR-3). A piece the user is rewatching now counts only
   * its episodes left. */
  rewatch: boolean;
  /** Not in the user's list (FR-6 flags it). */
  missing: boolean;
  /** What the piece is to the franchise: the user's mark, else AniList's role (task 5.9); null for a TV season. */
  role: ContentRole | null;
  /** The role is the user's mark, not AniList's. */
  marked: boolean;
}

export interface Suggestion {
  /** The list entry the suggestion starts from. */
  entry: ListEntry;
  /** The franchise it belongs to (`Franchise.key`), so the page can defer it (DF-1). */
  franchiseKey: number;
  /** 'new': nothing of the franchise watched or started (FR-5); 'continue': goes on from where the user is, and
   * always for a piece already started; 'rewatch': starts the franchise again from the first piece, then the new
   * ones (FR-3). */
  kind: 'new' | 'continue' | 'rewatch';
  plan: PlanPiece[];
  /** Sum of the plan's known episodes; `episodesKnown` is false when a piece has no count yet. */
  episodes: number;
  episodesKnown: boolean;
  /** Minutes of the plan's known episodes, from AniList's duration. */
  minutes: number | null;
  /** The user's average score on the franchise's scored pieces, 0 when none (FR-2). */
  franchiseScore: number;
  /** When the user finished the last finished piece of the franchise (FR-4). */
  lastCompletedAt: Date | null;
  /** AniList has no finish date for it: `lastCompletedAt` is the last change of that entry instead (FR-3). */
  lastCompletedEstimated: boolean;
  /** Taste fit in score points around the user's average, with AniList's average mixed in (TA-4). */
  value: number;
  /** The genres and tags that say most about the fit, strongest first. */
  matches: TasteMatch[];
  averageScore: number | null;
  /** The suggested piece alone, without the rewatch before it or the pieces after it: the "short" mood can offer
   * just that (G5 comparison, 2026-12-05). */
  nextPart: Pick<Suggestion, 'episodes' | 'episodesKnown' | 'minutes'>;
  /** FB-1: the user said "Not now" until this day; such a suggestion is only in `notNow`. */
  notNowUntil?: Date;
  /** What let the franchise be suggested again (B3.4): a deferral whose day has come (DF-1), else, for a rewatch,
   * the gap after the last finished piece (FR-3). Absent when neither held it. The feedback log keeps it. */
  unlockedBy?: 'deferral' | 'sequel-gap';
}

export interface WaitingItem {
  entry: ListEntry;
  /** The franchise it belongs to (`Franchise.key`). */
  franchiseKey: number;
  rule: 'FR-3' | 'DF-1';
  unlocksAt: Date;
  lastCompletedAt: Date | null;
  lastCompletedEstimated: boolean;
}

/** A list entry the plan leaves out (CT-1, task 5.9): AniList calls it a recap, or the user marked it. */
export interface LeftOutItem {
  entry: ListEntry;
  role: 'recap' | 'filler';
  marked: boolean;
}

/** FB-1: a franchise the user is not interested in; listed so it can be suggested again. */
export interface HiddenItem {
  entry: ListEntry;
  franchiseKey: number;
}

export interface ComingItem {
  entry: ListEntry;
  /** AV-1: not released yet; AV-2: still airing. */
  rule: 'AV-1' | 'AV-2';
}

export interface Recommendations {
  rulesetVersion: number;
  /** Best first: [0] is the main pick (OUT-1). */
  ranked: Suggestion[];
  /** Blocked by the 2-year rule or a deferral, soonest first (OUT-3). */
  waiting: WaitingItem[];
  /** Not released yet or still airing (OUT-4). */
  coming: ComingItem[];
  /** Still airing and watched week by week (AV-2): listed apart, never the main pick (G5 comparison, 2026-12-05). */
  airing: ListEntry[];
  /** Recaps and filler left out (CT-1, task 5.9); the cleanup list (5.2) shows them. */
  leftOut: LeftOutItem[];
  /** FB-1: suggestions the user said "Not now" to, best first; never the main pick or a mood alternative. */
  notNow: Suggestion[];
  /** FB-1: franchises the user is not interested in; no suggestion and no Waiting row comes from them. */
  hidden: HiddenItem[];
  taste: TasteProfile;
}

/** IN-1: only entries the user has not finished or dropped. */
const CANDIDATE_STATUSES = new Set(['CURRENT', 'PLANNING', 'PAUSED']);
const WATCHED_STATUSES = new Set(['COMPLETED', 'REPEATING']);

/** CT-1 (task 5.9): with the setting on, a recap or filler never goes in a plan or a suggestion. */
const leftOut = (item: FranchiseItem, settings: RuleSettings) =>
  settings.skipRecaps && (item.role === 'recap' || item.role === 'filler');

/**
 * The suggestion rules (task 5.1, catalog RECOMMENDATION-RULES.md, decided at G5) over the user's own list, on the
 * device. `now` is today's real date (IN-4). Each rule keeps its id in a comment, so tests and code meet.
 */
export function recommend(
  entries: readonly ListEntry[],
  now: Date,
  settings: RuleSettings,
  deferrals: readonly Deferral[] = [],
  marks: ReadonlyMap<number, ContentRole> = new Map(),
  hidden: readonly HiddenFranchise[] = [],
): Recommendations {
  const taste = analyseTaste(entries, now, settings);
  const episodesOf = knownEpisodes(entries);
  const result: Recommendations = {
    rulesetVersion: RULESET_VERSION,
    ranked: [],
    waiting: [],
    coming: [],
    airing: [],
    leftOut: [],
    notNow: [],
    hidden: [],
    taste,
  };

  for (const found of groupFranchises(entries)) {
    // Γ of 5.9: the user's mark beats AniList's role everywhere.
    const grouped: Franchise = {
      key: found.key,
      items: found.items.map((item) => {
        const mark = marks.get(item.mediaId);
        return mark ? { ...item, role: mark, marked: true } : item;
      }),
    };
    // DF-1: with several deferrals on one franchise, the latest date holds, with its order and skipped pieces.
    const deferral = deferrals
      .filter((d) => grouped.items.some((item) => item.mediaId === d.mediaId))
      .reduce<Deferral | undefined>((last, d) => (!last || d.notBefore > last.notBefore ? d : last), undefined);
    const franchise: Franchise = { key: grouped.key, items: arrangeFranchise(grouped.items, deferral) };
    // FB-1: the latest still active "Not now" or "Not interested" on any piece of the franchise holds it whole.
    const held = activeFeedback(grouped.items, hidden, now);
    if (held?.choice === 'not-interested') {
      const shown =
        grouped.items.find((item) => item.mediaId === held.mediaId)?.entry ??
        grouped.items.find((item) => item.entry)?.entry;
      if (shown) result.hidden.push({ entry: shown, franchiseKey: grouped.key });
    }
    const notInterested = held?.choice === 'not-interested';
    const franchiseKey = franchise.key;
    const items = franchise.items;
    // What the user watched and scored counts whole, skipped pieces too: skipping only shapes the plan.
    const watched = grouped.items.filter((item) => item.entry && WATCHED_STATUSES.has(item.entry.status));
    const { date: lastCompletedAt, estimated: lastCompletedEstimated } = lastFinished(watched);
    const scores = grouped.items.map((item) => item.entry?.score ?? 0).filter((score) => score > 0);
    const franchiseScore = scores.length ? round1(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;

    const available: FranchiseItem[] = [];
    // A piece watched week by week keeps its franchise "in progress" for the other pieces (FR-1, FR-3).
    let airingHere = false;
    for (const item of items) {
      const entry = item.entry;
      if (!entry || !CANDIDATE_STATUSES.has(entry.status)) continue;
      // CT-1: recaps and filler are left out and listed for cleanup: AniList's summaries and compilations, and
      // what the user marked (G5, decision 2; task 5.9).
      if (leftOut(item, settings)) {
        result.leftOut.push({ entry, role: item.role as LeftOutItem['role'], marked: !!item.marked });
        continue;
      }
      const watching = isWatching(entry, settings);
      // AV-1: not released yet goes only to Coming.
      if (entry.media.status === 'NOT_YET_RELEASED') {
        result.coming.push({ entry, rule: 'AV-1' });
        continue;
      }
      // AV-2: still airing waits, unless the user watches it week by week (Watching): that one is listed apart,
      // never the main pick. A paused one waits too. With AV-2 off, airing makes no difference.
      if (entry.media.status === 'RELEASING' && settings.waitForReleasing) {
        if (watching && entry.status === 'CURRENT') {
          result.airing.push(entry);
          airingHere = true;
        } else {
          result.coming.push({ entry, rule: 'AV-2' });
        }
        continue;
      }
      available.push(item);
    }
    // FR-1: the franchise is one suggestion, from the piece the user is watching, else its first open piece;
    // without FR-1, every open piece is one. A forgotten Planning season never hides the one in progress.
    const inProgress = available.find((item) => isWatching(item.entry as ListEntry, settings));
    const starts = settings.wholeFranchise ? [inProgress ?? available[0]].filter((item) => !!item) : available;

    for (const start of starts) {
      const entry = start.entry as ListEntry;
      const started = isWatching(entry, settings) || airingHere;
      // OUT-3: a held franchise lists every open piece it holds back, not only the first (G5 comparison).
      const holds = (settings.wholeFranchise ? available : [start]).map((item) => item.entry as ListEntry);
      // FB-1: "Not interested" also keeps the franchise out of Waiting.
      if (notInterested) continue;
      // DF-1 overrides FR-3 both ways; FR-3 only holds back what the user has not started.
      if (deferral) {
        if (now < deferral.notBefore) {
          for (const piece of holds) {
            result.waiting.push({
              entry: piece,
              franchiseKey,
              rule: 'DF-1',
              unlocksAt: deferral.notBefore,
              lastCompletedAt,
              lastCompletedEstimated,
            });
          }
          continue;
        }
      } else if (!started && watched.length && settings.sequelGapMonths > 0 && lastCompletedAt) {
        const unlocksAt = addMonths(lastCompletedAt, settings.sequelGapMonths);
        if (now < unlocksAt) {
          for (const piece of holds) {
            result.waiting.push({
              entry: piece,
              franchiseKey,
              rule: 'FR-3',
              unlocksAt,
              lastCompletedAt,
              lastCompletedEstimated,
            });
          }
          continue;
        }
      }
      // FR-5: nothing watched from the franchise, no time limit.
      // FR-1: a piece already started is always continued, even when nothing of the franchise is finished yet.
      const kind: Suggestion['kind'] = started
        ? 'continue'
        : !watched.length
          ? 'new'
          : settings.sequelGapMonths === 0
            ? 'continue'
            : 'rewatch';
      const plan = planFor(franchise, start, kind, settings, episodesOf, available);
      const unlockedBy = deferral ? 'deferral' : kind === 'rewatch' ? 'sequel-gap' : undefined;
      const fit = tasteFit(entry.media, taste);
      const average = entry.media.averageScore ?? null;
      const share = average === null || !taste.scored ? 0 : AVERAGE_SCORE_SHARE[settings.averageScoreWeight];
      // TA-4: AniList's average counts, less than the user's own taste.
      const value = share ? (1 - share) * fit.value + share * ((average as number) / 10 - taste.mean) : fit.value;
      const suggestion: Suggestion = {
        entry,
        franchiseKey,
        kind,
        ...(unlockedBy ? { unlockedBy } : {}),
        plan,
        ...totals(plan, entries),
        franchiseScore: watched.length ? franchiseScore : 0,
        lastCompletedAt,
        lastCompletedEstimated,
        value,
        matches: fit.matches,
        averageScore: average,
        nextPart: totals(
          plan.filter((piece) => piece.mediaId === entry.media.id),
          entries,
        ),
      };
      if (held?.until) result.notNow.push({ ...suggestion, notNowUntil: held.until });
      else result.ranked.push(suggestion);
    }
  }

  result.ranked = rank(result.ranked, settings);
  result.notNow = rank(result.notNow, settings);
  result.waiting.sort((a, b) => a.unlocksAt.getTime() - b.unlocksAt.getTime() || a.entry.media.id - b.entry.media.id);
  result.coming.sort((a, b) => a.entry.media.id - b.entry.media.id);
  return result;
}

/**
 * FB-1: the franchise's latest feedback that still holds: "Not interested" always, "Not now" until its day. With
 * several, the last one in the list (the newest) counts.
 */
function activeFeedback(
  items: readonly FranchiseItem[],
  hidden: readonly HiddenFranchise[],
  now: Date,
): HiddenFranchise | undefined {
  const ids = new Set(items.map((item) => item.mediaId));
  return hidden.filter((h) => ids.has(h.mediaId) && (!h.until || now < h.until)).at(-1);
}

/** FR-1: what the user is watching comes first (G5 comparison, 2026-12-05); each group is ranked by rankByTaste. */
function rank(suggestions: Suggestion[], settings: RuleSettings): Suggestion[] {
  const started = suggestions.filter((s) => isWatching(s.entry, settings));
  const rest = suggestions.filter((s) => !isWatching(s.entry, settings));
  return [...rankByTaste(started), ...rankByTaste(rest)];
}

/** IN-3: episodes watched, or Watching at 0 episodes when the user does not treat that as a backlog. */
function isWatching(entry: ListEntry, settings: RuleSettings): boolean {
  return entry.progress > 0 || (entry.status === 'CURRENT' && !settings.backlogIsPlanning);
}

/**
 * Best taste fit first. Then FR-2: the places held by franchises the user already scored are re-filled by franchise
 * score, so a franchise scored 7 never ranks above one scored 10, while new series keep their places.
 */
function rankByTaste(suggestions: Suggestion[]): Suggestion[] {
  const sorted = [...suggestions].sort((a, b) => b.value - a.value || a.entry.media.id - b.entry.media.id);
  const scoredSlots = sorted.flatMap((s, i) => (s.franchiseScore > 0 ? [i] : []));
  const byFranchise = scoredSlots
    .map((i) => sorted[i])
    .sort((a, b) => b.franchiseScore - a.franchiseScore || b.value - a.value || a.entry.media.id - b.entry.media.id);
  scoredSlots.forEach((slot, i) => (sorted[slot] = byFranchise[i]));
  return sorted;
}

/**
 * DF-1: the franchise in the user's own order, without the pieces the user skips. The ordered pieces take the places
 * they had in AniList's order, so a piece the order leaves out, or one AniList adds later, keeps its place.
 */
export function arrangeFranchise(items: readonly FranchiseItem[], deferral?: Deferral): FranchiseItem[] {
  if (!deferral) return [...items];
  const skip = new Set(deferral.skip ?? []);
  const kept = items.filter((item) => !skip.has(item.mediaId));
  const place = new Map((deferral.order ?? []).map((id, i) => [id, i]));
  const slots = kept.flatMap((item, i) => (place.has(item.mediaId) ? [i] : []));
  const moved = slots.map((i) => kept[i]).sort((a, b) => (place.get(a.mediaId) ?? 0) - (place.get(b.mediaId) ?? 0));
  slots.forEach((slot, i) => (kept[slot] = moved[i]));
  return kept.map((item, i) => ({ ...item, position: i + 1 }));
}

/**
 * FR-6 and FR-1: the pieces to watch in order. A rewatch starts from the first piece; otherwise the plan starts at
 * the suggested piece. Finished pieces after it are skipped, recaps and filler too (CT-1); missing ones are flagged.
 */
function planFor(
  franchise: Franchise,
  start: FranchiseItem,
  kind: Suggestion['kind'],
  settings: RuleSettings,
  episodesOf: Map<number, number | null>,
  available: FranchiseItem[],
): PlanPiece[] {
  const plan: PlanPiece[] = [];
  const open = new Set(available.map((item) => item.mediaId));
  for (const item of franchise.items) {
    const before = item.position < start.position;
    if (leftOut(item, settings)) continue;
    if (item.mediaId === start.mediaId) {
      plan.push(piece(item, episodesOf, false));
      if (!settings.wholeFranchise) break;
      continue;
    }
    const watched = !!item.entry && WATCHED_STATUSES.has(item.entry.status);
    if (before) {
      if (kind === 'rewatch' && watched) plan.push(piece(item, episodesOf, true));
      else if (!item.entry) plan.push(piece(item, episodesOf, false));
      continue;
    }
    if (open.has(item.mediaId) || !item.entry) plan.push(piece(item, episodesOf, false));
  }
  return plan;
}

function piece(item: FranchiseItem, episodesOf: Map<number, number | null>, rewatch: boolean): PlanPiece {
  return {
    mediaId: item.mediaId,
    title: item.title,
    format: item.format,
    episodes: item.entry ? item.entry.media.episodes : (episodesOf.get(item.mediaId) ?? null),
    rewatch,
    missing: !item.entry,
    role: item.role,
    marked: !!item.marked,
  };
}

/**
 * How many plan pieces count and show: everything up to the last piece in the list. Missing pieces between list
 * pieces are gaps to watch; missing pieces after the last one (ONE PIECE has dozens of movies) are only counted.
 */
export function listedPlanLength(plan: readonly PlanPiece[]): number {
  for (let i = plan.length - 1; i >= 0; i--) if (!plan[i].missing) return i + 1;
  return 0;
}

/**
 * Episodes of the plan up to its last listed piece; a started piece counts only what is left of it. Minutes from
 * each piece's duration.
 */
function totals(
  plan: PlanPiece[],
  entries: readonly ListEntry[],
): Pick<Suggestion, 'episodes' | 'episodesKnown' | 'minutes'> {
  const byMedia = new Map(entries.map((entry) => [entry.media.id, entry]));
  let episodes = 0;
  let minutes = 0;
  let minutesKnown = true;
  let episodesKnown = true;
  for (const part of plan.slice(0, listedPlanLength(plan))) {
    if (part.episodes === null) {
      episodesKnown = false;
      minutesKnown = false;
      continue;
    }
    const entry = byMedia.get(part.mediaId);
    const full = !entry || (part.rewatch && entry.status !== 'REPEATING');
    const left = full ? part.episodes : Math.max(0, part.episodes - entry.progress);
    episodes += left;
    const duration = entry?.media.duration ?? null;
    if (duration === null) minutesKnown = false;
    else minutes += left * duration;
  }
  return { episodes, episodesKnown, minutes: minutesKnown ? minutes : null };
}

/** Episode counts of related anime the list does not have, from the relations AniList sent. */
function knownEpisodes(entries: readonly ListEntry[]): Map<number, number | null> {
  const result = new Map<number, number | null>();
  for (const entry of entries) {
    for (const relation of Array.isArray(entry.media.relations) ? entry.media.relations : []) {
      if (relation?.media && !result.has(relation.media.id)) result.set(relation.media.id, relation.media.episodes);
    }
  }
  return result;
}

/**
 * FR-3 and FR-4: when the user finished the franchise's last finished piece. A piece with no finish date on AniList
 * (common after a bulk import) counts at its entry's last change instead, so the 2-year rule never skips it.
 */
function lastFinished(watched: FranchiseItem[]): { date: Date | null; estimated: boolean } {
  let result: { date: Date | null; estimated: boolean } = { date: null, estimated: false };
  for (const item of watched) {
    const entry = item.entry as ListEntry;
    const known = toDate(entry.completedAt, 'end');
    const date = known ?? (entry.updatedAt > 0 ? new Date(entry.updatedAt * 1000) : null);
    if (date && (!result.date || date > result.date)) result = { date, estimated: !known };
  }
  return result;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
