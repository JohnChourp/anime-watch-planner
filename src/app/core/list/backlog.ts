import type { ListEntry, ListStatus } from './anilist-list';

/**
 * How much is left to watch (B4.2): episodes left times each anime's episode length, from the list on the device,
 * with no AniList call. The pace comes from the anime finished in the last 12 months (decision 2, 2026-12-09).
 */

/** The tabs with something left to watch; Completed and Dropped have none. */
export const BACKLOG_STATUSES: readonly ListStatus[] = ['CURRENT', 'PLANNING', 'REPEATING', 'PAUSED'];

export interface Backlog {
  /** Episodes left, of the anime whose episode count AniList knows. */
  episodes: number;
  /** Minutes of those episodes whose length AniList knows. */
  minutes: number;
  /** False when an anime has no episode count or no episode length yet: there is then more than this. */
  known: boolean;
}

const DAY_MS = 86_400_000;
/** The pace looks back this far. */
const PACE_DAYS = 365;
/** Under one episode a month (12 in the 12 months) the pace says nothing useful, so no date (review of #24). */
const MIN_PACE_EPISODES = 12;

/** Episodes left of one entry: those after its progress, in every tab, as What next counts them; null when unknown. */
export function episodesLeft(entry: ListEntry): number | null {
  const total = entry.media.episodes;
  if (total == null) return null;
  return Math.max(0, total - entry.progress);
}

export function backlog(entries: readonly ListEntry[]): Backlog {
  let episodes = 0;
  let minutes = 0;
  let known = true;
  for (const entry of entries) {
    const left = episodesLeft(entry);
    if (left === null) {
      known = false;
      continue;
    }
    if (!left) continue;
    episodes += left;
    const duration = entry.media.duration ?? null;
    if (duration && duration > 0) minutes += left * duration;
    else known = false;
  }
  return { episodes, minutes, known };
}

/** "942 episodes left · about 16 days"; a "+" when an anime has no episode count or length yet. */
export function backlogLabel({ episodes, minutes, known }: Backlog): string {
  if (!episodes) return known ? 'Nothing left to watch' : 'Length not known yet';
  const count = `${episodes.toLocaleString('en-US')}${known ? '' : '+'} episode${episodes === 1 && known ? '' : 's'} left`;
  return minutes > 0 ? `${count} · about ${timeLabel(minutes)}` : count;
}

/** "45 min", "21 h", "16 days": days once it is two days or more of watching without a stop. */
export function timeLabel(minutes: number): string {
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(minutes / 1440).toLocaleString('en-US')} days`;
}

/**
 * Episodes a day over the last 12 months: every episode of each anime finished in them, on the day it was finished.
 * An estimate: rewatches and the anime still being watched do not count. Null when nothing was finished.
 */
export function watchPace(entries: readonly ListEntry[], now: number): number | null {
  const today = calendarDay(now);
  let episodes = 0;
  for (const entry of entries) {
    if (entry.status !== 'COMPLETED' || !entry.media.episodes) continue;
    const day = finishedDay(entry);
    if (day !== null && day <= today && day > today - PACE_DAYS) episodes += entry.media.episodes;
  }
  return episodes > 0 ? episodes / PACE_DAYS : null;
}

/** "At your pace, about 2.7 a day: done around Nov 2027"; null with no pace, one under 1 a month, or nothing left. */
export function paceLabel(episodes: number, pace: number | null, now: number): string | null {
  if (!pace || Math.round(pace * PACE_DAYS) < MIN_PACE_EPISODES || !episodes) return null;
  const done = new Date((calendarDay(now) + Math.ceil(episodes / pace)) * DAY_MS);
  const month = done.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return `At your pace, about ${rateLabel(pace)}: done around ${month}`;
}

/** "2.7 a day", "4 a week" or "2 a month"; never under 1 a month (`paceLabel` stops there). */
function rateLabel(perDay: number): string {
  if (perDay >= 1) return `${Math.round(perDay * 10) / 10} a day`;
  const perWeek = Math.round(perDay * 7);
  if (perWeek >= 1) return `${perWeek} a week`;
  return `${Math.round(perDay * 30)} a month`;
}

/** Days since 1970 of this device's calendar day. */
function calendarDay(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

/** The day AniList says the entry was finished, when it has the whole date. */
function finishedDay(entry: ListEntry): number | null {
  const date = entry.completedAt;
  if (!date || !Number.isSafeInteger(date.year) || !Number.isSafeInteger(date.month) || !Number.isSafeInteger(date.day))
    return null;
  return Date.UTC(date.year as number, (date.month as number) - 1, date.day as number) / DAY_MS;
}
