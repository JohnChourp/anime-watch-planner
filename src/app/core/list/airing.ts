import type { ListEntry } from './anilist-list';

/**
 * "Ep 8 in 2d 4h" on the Watching cards (B2.1, ClickUp 1amndjnuf7z), from the airing data already on the device:
 * no AniList call. AniList's next airing episode comes with the full list, the changes check and the answer to every
 * write of the entry, so a +1 brings fresh data for that show; a show left untouched keeps it up to 30 days.
 */

/** Airing data older than this shows the day only, with "~": a delay announced since may be missing (2026-12-08). */
export const AIRING_EXACT_MS = 7 * 24 * 60 * 60 * 1000;

export interface NextEpisode {
  episode: number;
  /**
   * Device time (ms) it airs, or null once it has aired. A past time stays when the data was already over 7 days old
   * then, for "~day" (review of #22, round 3).
   */
  airingAt: number | null;
  /**
   * The airing data is under 7 days old, so the time is shown to the minute; otherwise the day only. Once the time has
   * passed, the data must have been under 7 days old when the episode was due.
   */
  exact: boolean;
  /** An episode has aired that the user has not watched: the "New" mark. */
  isNew: boolean;
}

/**
 * The next episode of a show the user watches while it airs (Watching and AniList's RELEASING, the shows AV-2 calls
 * "Airing weekly"), or null. `fetchedAt` is when the list was last fetched in full; an entry AniList sent since,
 * after a +1 for example, carries a newer `updatedAt`. Once the time has passed, the card says only that the episode
 * is out; if the data was already older than 7 days by then, it keeps the day with "~" and marks nothing new for that
 * episode, until fresh data comes (pull down or +1). Nothing is shown once the user has watched AniList's next
 * episode, aired or not (a platform may stream it before the broadcast time AniList gives): the next one is never
 * guessed, as a show can pause for two or three weeks (10 of the 50 most popular airing shows had such a break,
 * measured 2026-12-08).
 */
export function nextEpisode(
  entry: ListEntry,
  progress: number,
  fetchedAt: number | null,
  now: number,
): NextEpisode | null {
  const next = entry.media.nextEpisode;
  if (entry.status !== 'CURRENT' || entry.media.status !== 'RELEASING' || !next) return null;
  if (progress >= next.episode) return null;
  const airingAt = next.airingAt * 1000;
  const dataAt = Math.max(fetchedAt ?? 0, entry.updatedAt * 1000);
  const behind = progress < next.episode - 1;
  if (airingAt <= now) {
    // Data already over 7 days old when the episode was due: it may have been delayed, so "~day" stays (#22, round 3).
    if (airingAt - dataAt > AIRING_EXACT_MS) return { episode: next.episode, airingAt, exact: false, isNew: behind };
    return { episode: next.episode, airingAt: null, exact: true, isNew: true };
  }
  return { episode: next.episode, airingAt, exact: now - dataAt <= AIRING_EXACT_MS, isNew: behind };
}

/**
 * "Ep 8 in 2d 4h", "Ep 8 ~Fri 11 Dec" when the data is older than 7 days (a day already past if the data was that old
 * when the episode was due), or "Ep 8 out".
 */
export function nextEpisodeLabel(next: NextEpisode, now: number): string {
  if (next.airingAt === null) return `Ep ${next.episode} out`;
  if (!next.exact) {
    const day = new Date(next.airingAt).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
    return `Ep ${next.episode} ~${day}`;
  }
  return `Ep ${next.episode} in ${countdown(next.airingAt - now)}`;
}

/** "2d 4h", "5h 20m" or "40m": the two largest units, rounded up to the minute. */
function countdown(ms: number): string {
  const total = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const minutes = total % 60;
  if (days) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours) return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}
