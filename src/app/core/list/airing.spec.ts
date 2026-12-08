import { AIRING_EXACT_MS, nextEpisode, nextEpisodeLabel } from './airing';
import type { ListEntry, ListStatus } from './anilist-list';

/** B2.1 (ClickUp 1amndjnuf7z): "Ep 8 in 2d 4h" on the Watching cards, from the airing data on the device. */
describe('nextEpisode', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  /** Tuesday 8 Dec 2026, 10:00 UTC. */
  const NOW = Date.UTC(2026, 11, 8, 10, 0);

  function entry({
    status = 'CURRENT' as ListStatus,
    media = 'RELEASING',
    episode = 8,
    airingAt = NOW + 2 * DAY + 4 * HOUR,
    updatedAt = NOW - HOUR,
    next = true,
  } = {}): ListEntry {
    return {
      id: 1,
      status,
      progress: 7,
      updatedAt: Math.floor(updatedAt / 1000),
      media: {
        id: 101,
        status: media,
        episodes: 12,
        nextEpisode: next ? { episode, airingAt: Math.floor(airingAt / 1000) } : null,
      },
    } as ListEntry;
  }

  const label = (value: ListEntry, progress = 7, fetchedAt: number | null = NOW - 20 * DAY) => {
    const next = nextEpisode(value, progress, fetchedAt, NOW);
    return next && nextEpisodeLabel(next, NOW);
  };

  it('counts down to the next episode as AniList gave it', () => {
    expect(label(entry())).toBe('Ep 8 in 2d 4h');
    expect(label(entry({ airingAt: NOW + 3 * DAY }))).toBe('Ep 8 in 3d');
    expect(label(entry({ airingAt: NOW + 5 * HOUR + 20 * MINUTE }))).toBe('Ep 8 in 5h 20m');
    expect(label(entry({ airingAt: NOW + 2 * HOUR }))).toBe('Ep 8 in 2h');
    expect(label(entry({ airingAt: NOW + 40 * MINUTE }))).toBe('Ep 8 in 40m');
    expect(label(entry({ airingAt: NOW + 10 * 1000 }))).toBe('Ep 8 in 1m');
    expect(nextEpisode(entry(), 7, null, NOW)?.isNew).toBe(false);
  });

  it('shows the day only, with "~", when the airing data is older than 7 days', () => {
    const old = { updatedAt: NOW - 20 * DAY, airingAt: Date.UTC(2026, 11, 11, 10, 0) };
    expect(label(entry(old), 7, NOW - AIRING_EXACT_MS)).toBe('Ep 8 in 3d');
    expect(label(entry(old), 7, NOW - AIRING_EXACT_MS - 1)).toBe('Ep 8 ~Fri 11 Dec');
    expect(label(entry(old), 7, null)).toBe('Ep 8 ~Fri 11 Dec');
  });

  it('trusts an entry AniList sent since the full list, after a +1 for example', () => {
    expect(label(entry({ updatedAt: NOW - 6 * DAY }), 7, NOW - 25 * DAY)).toBe('Ep 8 in 2d 4h');
    expect(label(entry({ updatedAt: NOW - 8 * DAY }), 7, NOW - 25 * DAY)).toMatch(/^Ep 8 ~/);
  });

  it('says an aired episode is out and marks it new while it is not watched, never guessing the next one', () => {
    const aired = entry({ airingAt: NOW - 5 * HOUR, updatedAt: NOW - 3 * DAY });
    expect(nextEpisode(aired, 7, null, NOW)).toEqual({ episode: 8, airingAt: null, exact: true, isNew: true });
    expect(label(aired)).toBe('Ep 8 out');
    expect(label(entry({ airingAt: NOW }))).toBe('Ep 8 out');
    expect(label(aired, 8)).toBeNull();
    expect(label(aired, 9)).toBeNull();
    // Under 7 days old when it was due, so still "out" though older than that now: a weekly show left for a while.
    const weekly = entry({ airingAt: NOW - 5 * DAY, updatedAt: NOW - 8 * DAY });
    expect(label(weekly, 7, null)).toBe('Ep 8 out');
    expect(label(entry({ airingAt: NOW - HOUR, updatedAt: NOW - HOUR - AIRING_EXACT_MS }), 7, null)).toBe('Ep 8 out');
  });

  it('keeps the day with "~" once the time passes, when the data was already older than 7 days by then', () => {
    // AniList may have delayed it since (review of #22, round 3): no "out", and no "New" for that episode.
    const stale = entry({ airingAt: NOW - HOUR, updatedAt: NOW - HOUR - AIRING_EXACT_MS - 1000 });
    expect(nextEpisode(stale, 7, null, NOW)).toMatchObject({ episode: 8, exact: false, isNew: false });
    expect(label(stale, 7, null)).toMatch(/^Ep 8 ~\w{3} \d{1,2} Dec$/);
    // An earlier aired episode is still new.
    expect(nextEpisode(stale, 5, null, NOW)?.isNew).toBe(true);
    // Data a day old when it was due, after a pull down for example: "out".
    expect(label(stale, 7, NOW - DAY)).toBe('Ep 8 out');
  });

  it('shows nothing when the user is already past the next episode AniList gives (an early stream)', () => {
    expect(label(entry(), 8)).toBeNull();
    expect(label(entry(), 9)).toBeNull();
    expect(label(entry({ updatedAt: NOW - 20 * DAY }), 8, null)).toBeNull();
  });

  it('marks it new when an episode before the next one is not watched yet', () => {
    expect(nextEpisode(entry(), 5, null, NOW)).toMatchObject({ episode: 8, isNew: true });
    expect(nextEpisode(entry(), 6, null, NOW)).toMatchObject({ episode: 8, isNew: true });
    expect(nextEpisode(entry(), 7, null, NOW)).toMatchObject({ episode: 8, isNew: false });
  });

  it('is shown only for a show the user watches while it airs', () => {
    expect(label(entry({ status: 'PLANNING' }))).toBeNull();
    expect(label(entry({ status: 'PAUSED' }))).toBeNull();
    expect(label(entry({ status: 'REPEATING' }))).toBeNull();
    expect(label(entry({ media: 'FINISHED' }))).toBeNull();
    expect(label(entry({ media: 'NOT_YET_RELEASED' }))).toBeNull();
    // A show on a break: AniList has no next episode.
    expect(label(entry({ next: false }))).toBeNull();
  });
});
