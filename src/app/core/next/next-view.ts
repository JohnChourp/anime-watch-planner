import type { ListEntry } from '../list/anilist-list';

import type { ComingItem, PlanPiece, Recommendations, Suggestion, WaitingItem } from './recommend';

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
  waiting: WaitingItem[];
  coming: ComingItem[];
  /** Cleanup (OUT-5, decided 2026-12-05): only recaps for now. A suggestion; AniList changes only on a tap. */
  cleanup: ListEntry[];
  rulesetVersion: number;
}

export function buildNextView(result: Recommendations): NextView {
  const [main = null, ...rest] = result.ranked;
  const used = new Set<Suggestion>();
  const alternatives: Alternative[] = [];
  const fits: Record<Mood, (s: Suggestion) => boolean> = {
    binge: (s) => s.episodes >= BINGE_MIN_EPISODES,
    short: (s) => s.minutes !== null && s.minutes > 0 && s.minutes <= SHORT_MAX_MINUTES,
    new: (s) => s.kind === 'new',
  };
  for (const mood of ['binge', 'short', 'new'] as const) {
    const pick = rest.find((s) => !used.has(s) && fits[mood](s));
    if (pick) {
      used.add(pick);
      alternatives.push({ mood, suggestion: pick });
    }
  }
  const order = main ? watchOrder(main) : { pieces: [], moreMissing: 0 };
  return {
    main,
    reasons: main ? reasonsFor(main) : [],
    watchOrder: order.pieces,
    moreMissing: order.moreMissing,
    alternatives,
    waiting: result.waiting,
    coming: result.coming,
    cleanup: result.skippedRecaps,
    rulesetVersion: result.rulesetVersion,
  };
}

/**
 * The watch order on the main card. A long franchise (ONE PIECE) has dozens of movies and specials that are not in
 * the list; those after the start piece are only counted, so the card stays short. Missing pieces before the start
 * stay listed: they are gaps to fill first.
 */
export function watchOrder(s: Suggestion): { pieces: PlanPiece[]; moreMissing: number } {
  const start = s.plan.findIndex((p) => p.mediaId === s.entry.media.id);
  const pieces = s.plan.filter((p, i) => !p.missing || i < start);
  return { pieces, moreMissing: s.plan.length - pieces.length };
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
        : `Next in a franchise you rated ${s.franchiseScore}`,
    );
  } else if (s.kind === 'rewatch') {
    const finished = s.lastCompletedAt
      ? `, last part finished ${s.lastCompletedEstimated ? 'about ' : ''}${dayLabel(s.lastCompletedAt)}`
      : '';
    lines.push(`You rated this franchise ${s.franchiseScore}${finished}: rewatch from the start, then the new part`);
  } else {
    lines.push('New to you: nothing of this franchise watched yet');
  }
  lines.push(lengthLabel(s));
  if (s.averageScore !== null) lines.push(`AniList users rate it ${s.averageScore}%`);
  return lines.slice(0, 4);
}

/** "52 episodes · about 21 h"; a "+" when a piece has no episode count yet. */
export function lengthLabel(s: Suggestion): string {
  const episodes = `${s.episodes}${s.episodesKnown ? '' : '+'} episode${s.episodes === 1 && s.episodesKnown ? '' : 's'}`;
  if (s.minutes === null || s.minutes <= 0) return episodes;
  const time = s.minutes < 90 ? `${s.minutes} min` : `${Math.round(s.minutes / 60)} h`;
  return `${episodes} · about ${time}`;
}

/** "10 Jun 2027", in UTC like the rules. */
export function dayLabel(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
