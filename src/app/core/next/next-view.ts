import type { ListEntry } from '../list/anilist-list';

import {
  listedPlanLength,
  type ComingItem,
  type HiddenItem,
  type LeftOutItem,
  type PlanPiece,
  type Recommendations,
  type Suggestion,
  type WaitingItem,
} from './recommend';

/** The mood alternatives of the page (OUT-2, decided 2026-12-05). The limits are tuned at the G5 comparison. */
export const BINGE_MIN_EPISODES = 24;
export const SHORT_MAX_MINUTES = 180;

export type Mood = 'binge' | 'short' | 'new';

export const MOOD_LABELS: Record<Mood, string> = {
  binge: 'A big binge',
  short: 'Something short for one evening',
  new: 'Something new',
};

export interface Alternative {
  mood: Mood;
  suggestion: Suggestion;
  /** "Short" may offer the next piece alone when the whole plan is too long (G5 comparison, 2026-12-05). */
  nextPartOnly: boolean;
}

/** What the "What next" page shows (task 5.5 and the lists of 5.2), built from the rules' result. */
export interface NextView {
  main: Suggestion | null;
  /** 3–4 lines on why, from the user's own data (OUT-1). */
  reasons: string[];
  /** The main pick's watch order as shown: missing pieces after the start are only counted (see watchOrder). */
  watchOrder: PlanPiece[];
  moreMissing: number;
  alternatives: Alternative[];
  /** The other suggestions, best first, so any of them can be deferred (task 5.7, approved 2026-12-05); the ones the
   * user said "Not now" to come last (FB-1, task 5.8). */
  more: Suggestion[];
  /** The order of the rules, best first: where a suggestion stood when the user gave feedback (task 5.8, Ε). */
  ranked: Suggestion[];
  /** "Not interested" franchises, so they can be suggested again (FB-1). */
  hidden: HiddenItem[];
  waiting: WaitingItem[];
  coming: ComingItem[];
  /** Watched week by week while it airs (AV-2); never the main pick. */
  airing: ListEntry[];
  /** Cleanup (OUT-5, decided 2026-12-05): recaps and filler, each with why. A suggestion; AniList changes only on
   * a tap. */
  cleanup: LeftOutItem[];
  rulesetVersion: number;
}

export function buildNextView(result: Recommendations): NextView {
  const [main = null, ...rest] = result.ranked;
  const used = new Set<Suggestion>();
  const alternatives: Alternative[] = [];
  const short = (length: Suggestion['nextPart']) =>
    length.minutes !== null && length.minutes > 0 && length.minutes <= SHORT_MAX_MINUTES;
  const fits: Record<Mood, (s: Suggestion) => boolean> = {
    binge: (s) => s.episodes >= BINGE_MIN_EPISODES,
    short: (s) => short(s) || short(s.nextPart),
    new: (s) => s.kind === 'new',
  };
  for (const mood of ['binge', 'short', 'new'] as const) {
    const pick = rest.find((s) => !used.has(s) && fits[mood](s));
    if (pick) {
      used.add(pick);
      alternatives.push({ mood, suggestion: pick, nextPartOnly: mood === 'short' && !short(pick) });
    }
  }
  const order = main ? watchOrder(main) : { pieces: [], moreMissing: 0 };
  return {
    main,
    reasons: main ? reasonsFor(main) : [],
    watchOrder: order.pieces,
    moreMissing: order.moreMissing,
    alternatives,
    more: [...rest.filter((s) => !used.has(s)), ...result.notNow],
    ranked: result.ranked,
    hidden: result.hidden,
    waiting: result.waiting,
    coming: result.coming,
    airing: result.airing,
    cleanup: result.leftOut,
    rulesetVersion: result.rulesetVersion,
  };
}

/**
 * The watch order on the main card, up to the last piece in the list. A long franchise (ONE PIECE) has dozens of
 * movies and specials that are not in the list; those after the last listed piece are only counted, so the card
 * stays short. Missing pieces before it stay listed: they are gaps to watch. The length counts the same pieces.
 */
export function watchOrder(s: Suggestion): { pieces: PlanPiece[]; moreMissing: number } {
  const shown = listedPlanLength(s.plan);
  return { pieces: s.plan.slice(0, shown), moreMissing: s.plan.length - shown };
}

/** At most 4 short lines, strongest first: taste, where the user stands in the franchise, length, AniList. */
export function reasonsFor(s: Suggestion): string[] {
  const lines: string[] = [];
  const liked = s.matches.filter((m) => m.affinity.value > 0).slice(0, 2);
  if (liked.length) {
    lines.push(`You rate ${liked.map((m) => `${m.name} ${m.affinity.mean.toFixed(1)}`).join(' and ')} on average`);
  }
  if (s.kind === 'continue') {
    const { progress } = s.entry;
    lines.push(
      progress > 0
        ? `You are on episode ${progress}${s.entry.media.episodes ? ` of ${s.entry.media.episodes}` : ''}`
        : s.franchiseScore > 0
          ? `Next in a franchise you rated ${s.franchiseScore}`
          : 'Next in a franchise you have watched',
    );
  } else if (s.kind === 'rewatch') {
    const finished = s.lastCompletedAt
      ? `, last part finished ${s.lastCompletedEstimated ? 'about ' : ''}${dayLabel(s.lastCompletedAt)}`
      : '';
    const rated = s.franchiseScore > 0 ? `You rated this franchise ${s.franchiseScore}` : 'You watched this franchise';
    lines.push(`${rated}${finished}: rewatch from the start, then the new part`);
  } else {
    lines.push('New to you: nothing of this franchise watched yet');
  }
  lines.push(lengthLabel(s));
  if (s.averageScore !== null) lines.push(`AniList users rate it ${s.averageScore}%`);
  return lines.slice(0, 4);
}

/** "52 episodes · about 21 h"; a "+" when a piece has no episode count yet (an airing series, say). */
export function lengthLabel(s: Pick<Suggestion, 'episodes' | 'episodesKnown' | 'minutes'>): string {
  if (!s.episodesKnown && s.episodes === 0) return 'Length not known yet';
  const episodes = `${s.episodes}${s.episodesKnown ? '' : '+'} episode${s.episodes === 1 && s.episodesKnown ? '' : 's'}`;
  if (s.minutes === null || s.minutes <= 0) return episodes;
  const time = s.minutes < 90 ? `${s.minutes} min` : `${Math.round(s.minutes / 60)} h`;
  return `${episodes} · about ${time}`;
}

/** "10 Jun 2027", in UTC like the rules. */
export function dayLabel(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Names for the page: English first, like search. Namesakes get the year and format, then the media id if still
 * the same, the way the list's picker tells them apart.
 */
export function titleLabels(entries: readonly ListEntry[]): Map<number, string> {
  const unique = [...new Map(entries.map((entry) => [entry.media.id, entry.media])).values()];
  const names = unique.map((media) => media.title.english || media.title.romaji || `Anime #${media.id}`);
  const count = (list: string[]) => list.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>());
  const nameCount = count(names);
  const qualified = unique.map((media, i) => {
    if (nameCount.get(names[i]) === 1) return names[i];
    const format = media.format === 'MOVIE' ? 'Movie' : media.format?.replaceAll('_', ' ');
    const details = [media.seasonYear, format].filter(Boolean).join(', ');
    return details ? `${names[i]} (${details})` : names[i];
  });
  const qualifiedCount = count(qualified);
  return new Map(
    unique.map((media, i) => [
      media.id,
      nameCount.get(names[i]) === 1 || qualifiedCount.get(qualified[i]) === 1
        ? qualified[i]
        : `${qualified[i]} #${media.id}`,
    ]),
  );
}
