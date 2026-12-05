import type { ListDate, ListEntry } from '../list/anilist-list';

import type { RuleSettings } from './rule-settings';

/** How much the user likes one genre or tag, from their own scores. */
export interface Affinity {
  /** The user's average score on titles with it (weights included), 0–10. */
  mean: number;
  /** Above 0: liked more than the user's average; below 0: less. Shrunk towards 0 when few titles say it. */
  value: number;
  /** Scored titles with it. */
  titles: number;
}

/** The user's taste from their own scores (task 5.3, rules TA-1 to TA-3). */
export interface TasteProfile {
  /** The user's plain average over scored titles (IN-2: score 0 is "no score", never counted). */
  mean: number;
  scored: number;
  genres: Map<string, Affinity>;
  tags: Map<string, Affinity>;
}

/** A genre or tag of a candidate that the user's scores say something about. */
export interface TasteMatch {
  name: string;
  kind: 'genre' | 'tag';
  affinity: Affinity;
}

/** With fewer weighted titles than this, a genre or tag counts only partly: one 10 is not a taste. */
const SHRINK = 3;
/** A tag on fewer of the user's scored titles says too little to count (G5 comparison, 2026-12-05). */
export const MIN_TAG_TITLES = 3;

/**
 * Finds the genres and tags the user scores highest and lowest (TA-1). A score at or below the threshold weighs
 * double, as many 10s say less than one 6 (TA-2); titles of the current mood weigh double too (TA-3). A tag counts
 * by its rank: 90 says more than 40.
 */
export function analyseTaste(entries: readonly ListEntry[], now: Date, settings: RuleSettings): TasteProfile {
  const scored = entries.filter((entry) => entry.score > 0);
  const mean = scored.length ? scored.reduce((sum, entry) => sum + entry.score, 0) / scored.length : 0;
  const moodFrom = addMonths(now, -settings.moodMonths);
  const genres = new Map<string, Sum>();
  const tags = new Map<string, Sum>();
  for (const entry of scored) {
    const weight = (entry.score <= settings.lowScoreThreshold ? 2 : 1) * (inMood(entry, moodFrom, now) ? 2 : 1);
    for (const genre of new Set(entry.media.genres ?? [])) add(genres, genre, weight, entry.score, mean);
    for (const tag of entry.media.tags ?? []) add(tags, tag.name, (weight * tag.rank) / 100, entry.score, mean);
  }
  return { mean, scored: scored.length, genres: toAffinities(genres), tags: toAffinities(tags) };
}

/**
 * How well an anime fits the user's taste, in score points around their average: the mean of the affinities of its
 * genres (weight 1) and tags (weight rank / 100). A genre or tag the user never scored counts as 0, neutral.
 * Also returns the matches that say most, strongest first, for the reasons on the page.
 */
export function tasteFit(media: ListEntry['media'], profile: TasteProfile): { value: number; matches: TasteMatch[] } {
  let sum = 0;
  let weights = 0;
  const matches: TasteMatch[] = [];
  for (const genre of new Set(media.genres ?? [])) {
    const affinity = profile.genres.get(genre);
    sum += affinity?.value ?? 0;
    weights += 1;
    if (affinity) matches.push({ name: genre, kind: 'genre', affinity });
  }
  for (const tag of media.tags ?? []) {
    const weight = tag.rank / 100;
    const seen = profile.tags.get(tag.name);
    const affinity = seen && seen.titles >= MIN_TAG_TITLES ? seen : undefined;
    sum += (affinity?.value ?? 0) * weight;
    weights += weight;
    if (affinity) matches.push({ name: tag.name, kind: 'tag', affinity });
  }
  matches.sort((a, b) => Math.abs(b.affinity.value) - Math.abs(a.affinity.value) || a.name.localeCompare(b.name));
  return { value: weights ? sum / weights : 0, matches };
}

interface Sum {
  weight: number;
  deviation: number;
  score: number;
  titles: number;
}

function add(sums: Map<string, Sum>, name: string, weight: number, score: number, mean: number): void {
  if (!name || !(weight > 0)) return;
  const sum = sums.get(name) ?? { weight: 0, deviation: 0, score: 0, titles: 0 };
  sum.weight += weight;
  sum.deviation += weight * (score - mean);
  sum.score += weight * score;
  sum.titles += 1;
  sums.set(name, sum);
}

function toAffinities(sums: Map<string, Sum>): Map<string, Affinity> {
  const result = new Map<string, Affinity>();
  for (const [name, sum] of sums) {
    result.set(name, {
      mean: sum.score / sum.weight,
      value: (sum.deviation / sum.weight) * (sum.weight / (sum.weight + SHRINK)),
      titles: sum.titles,
    });
  }
  return result;
}

/** Rewatched, or started or finished in the mood window (TA-3). */
function inMood(entry: ListEntry, from: Date, now: Date): boolean {
  if (entry.status === 'REPEATING' || entry.repeat > 0) return true;
  return [entry.completedAt, entry.startedAt].some((date) => {
    const day = toDate(date, 'start');
    return !!day && day >= from && day <= now;
  });
}

/**
 * An AniList date as a UTC day. A missing month or day takes the first or the last possible day, as the caller
 * asks: the rules use the last one where an early guess would suggest something too soon.
 */
export function toDate(date: ListDate | null | undefined, missing: 'start' | 'end'): Date | null {
  if (!date || typeof date !== 'object' || !Number.isSafeInteger(date.year)) return null;
  const year = date.year as number;
  if (!Number.isSafeInteger(date.month)) {
    return missing === 'start' ? new Date(Date.UTC(year, 0, 1)) : new Date(Date.UTC(year, 11, 31));
  }
  const month = (date.month as number) - 1;
  if (!Number.isSafeInteger(date.day)) {
    return missing === 'start' ? new Date(Date.UTC(year, month, 1)) : new Date(Date.UTC(year, month + 1, 0));
  }
  return new Date(Date.UTC(year, month, date.day as number));
}

/** Calendar months later (or earlier); the 31st becomes the month's last day. */
export function addMonths(date: Date, months: number): Date {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  target.setUTCHours(date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds());
  return target;
}
