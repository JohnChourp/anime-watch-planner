import { buildNextView, dayLabel, lengthLabel, reasonsFor, titleLabels, watchOrder } from './next-view';
import { recommend, type PlanPiece, type Suggestion } from './recommend';
import { DEFAULT_RULE_SETTINGS, RULESET_VERSION } from './rule-settings';
import { rel, testEntry } from './test-entries';

const now = new Date(Date.UTC(2026, 11, 5));

const suggestion = (over: Partial<Suggestion>): Suggestion => ({
  entry: testEntry({ id: 1 }),
  franchiseKey: 1,
  kind: 'new',
  plan: [],
  episodes: 12,
  episodesKnown: true,
  minutes: 288,
  franchiseScore: 0,
  lastCompletedAt: null,
  lastCompletedEstimated: false,
  value: 0,
  matches: [],
  averageScore: null,
  nextPart: { episodes: 12, episodesKnown: true, minutes: 288 },
  ...over,
});

describe('buildNextView', () => {
  it('takes the best suggestion as the main pick and one alternative per mood, never twice', () => {
    const entries = [
      testEntry({ id: 10, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 1, genres: ['Action'], episodes: 12 }), // main
      testEntry({ id: 2, episodes: 50 }), // binge
      testEntry({ id: 3, episodes: 1, duration: 110, format: 'MOVIE' }), // short
      testEntry({ id: 4, episodes: 13 }), // new
    ];
    const view = buildNextView(recommend(entries, now, DEFAULT_RULE_SETTINGS));
    expect(view.main?.entry.media.id).toBe(1);
    expect(view.alternatives.map((a) => [a.mood, a.suggestion.entry.media.id])).toEqual([
      ['binge', 2],
      ['short', 3],
      ['new', 4],
    ]);
    expect(view.rulesetVersion).toBe(RULESET_VERSION);
  });

  it('lists every other suggestion under More, best first, once (5.7)', () => {
    const entries = [1, 2, 3, 4, 5, 6, 7].map((id) => testEntry({ id, episodes: 12 }));
    const result = recommend(entries, now, DEFAULT_RULE_SETTINGS);
    const view = buildNextView(result);
    const shown = new Set([view.main, ...view.alternatives.map((a) => a.suggestion)]);
    expect(view.more).toEqual(result.ranked.filter((s) => !shown.has(s)));
    expect(view.more.length + shown.size).toBe(7);
  });

  it('puts the "Not now" suggestions last under More, never as the main pick (5.8)', () => {
    const entries = [1, 2].map((id) => testEntry({ id, episodes: 12 }));
    const until = new Date(Date.UTC(2027, 0, 4));
    const result = recommend(entries, now, DEFAULT_RULE_SETTINGS, [], new Map(), [
      { mediaId: 1, choice: 'not-now', until },
      { mediaId: 2, choice: 'not-now', until },
    ]);
    const view = buildNextView(result);
    expect(view.main).toBeNull();
    expect(view.more.map((s) => s.entry.media.id).sort()).toEqual([1, 2]);
    expect(view.ranked).toEqual([]);
  });

  it('leaves out a mood with no suggestion, and lists recaps for cleanup', () => {
    const entries = [
      testEntry({ id: 1, episodes: 12, relations: [rel(2, 'SUMMARY')] }),
      testEntry({ id: 2, format: 'MOVIE' }),
    ];
    const view = buildNextView(recommend(entries, now, DEFAULT_RULE_SETTINGS));
    expect(view.main?.entry.media.id).toBe(1);
    expect(view.alternatives).toEqual([]);
    expect(view.cleanup.map((e) => e.entry.media.id)).toEqual([2]);
  });

  it('shows nothing to pick from an empty list', () => {
    const view = buildNextView(recommend([], now, DEFAULT_RULE_SETTINGS));
    expect(view.main).toBeNull();
    expect(view.reasons).toEqual([]);
  });
});

describe('buildNextView, G5 comparison', () => {
  it('offers the next piece alone as "short" when the whole plan is too long', () => {
    const entries = [
      testEntry({ id: 10, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 9, genres: ['Action'] }), // main
      testEntry({ id: 1, status: 'COMPLETED', score: 9, completed: [2023, 1, 1], relations: [rel(2, 'SEQUEL')] }),
      testEntry({ id: 2, format: 'MOVIE', episodes: 1, duration: 100, relations: [rel(1, 'PREQUEL')] }),
    ];
    const view = buildNextView(recommend(entries, now, DEFAULT_RULE_SETTINGS));
    const short = view.alternatives.find((a) => a.mood === 'short');
    expect(short?.suggestion.entry.media.id).toBe(2);
    expect(short?.nextPartOnly).toBe(true);
  });

  it('lists what airs week by week apart, never as the main pick', () => {
    const entries = [
      testEntry({ id: 1, status: 'CURRENT', progress: 40, mediaStatus: 'RELEASING', episodes: null }),
      testEntry({ id: 2 }),
    ];
    const view = buildNextView(recommend(entries, now, DEFAULT_RULE_SETTINGS));
    expect(view.main?.entry.media.id).toBe(2);
    expect(view.airing.map((entry) => entry.media.id)).toEqual([1]);
  });
});

describe('reasonsFor', () => {
  const affinity = (mean: number, value: number) => ({ mean, value, titles: 3 });

  it('says which liked genres fit, where the user stands, the length and AniList, at most 4 lines', () => {
    const lines = reasonsFor(
      suggestion({
        kind: 'rewatch',
        franchiseScore: 10,
        lastCompletedAt: new Date(Date.UTC(2024, 5, 10)),
        episodes: 36,
        minutes: 864,
        averageScore: 84,
        matches: [
          { name: 'Sports', kind: 'genre', affinity: affinity(9.7, 0.8) },
          { name: 'Romance', kind: 'genre', affinity: affinity(6.1, -0.9) },
          { name: 'Boxing', kind: 'tag', affinity: affinity(9.6, 0.5) },
        ],
      }),
    );
    expect(lines).toEqual([
      'You rate Sports 9.7 and Boxing 9.6 on average',
      'You rated this franchise 10, last part finished 10 Jun 2024: rewatch from the start, then the new part',
      '36 episodes · about 14 h',
      'AniList users rate it 84%',
    ]);
  });

  it('says "about" for a finish date AniList does not have, and the episode for a season in progress', () => {
    const rewatch = reasonsFor(
      suggestion({
        kind: 'rewatch',
        franchiseScore: 9,
        lastCompletedAt: new Date(Date.UTC(2025, 0, 2)),
        lastCompletedEstimated: true,
      }),
    );
    expect(rewatch[0]).toContain('finished about 2 Jan 2025');
    const continuing = reasonsFor(suggestion({ kind: 'continue', entry: testEntry({ id: 1, progress: 5 }) }));
    expect(continuing[0]).toBe('You are on episode 5 of 12');
    expect(reasonsFor(suggestion({}))[0]).toBe('New to you: nothing of this franchise watched yet');
  });

  it('never says "rated 0" for a franchise watched without a score', () => {
    expect(reasonsFor(suggestion({ kind: 'continue' }))[0]).toBe('Next in a franchise you have watched');
    expect(reasonsFor(suggestion({ kind: 'rewatch' }))[0]).toBe(
      'You watched this franchise: rewatch from the start, then the new part',
    );
  });
});

describe('lengthLabel without any count', () => {
  it('says the length is not known instead of "0+ episodes"', () => {
    expect(lengthLabel(suggestion({ episodes: 0, episodesKnown: false, minutes: null }))).toBe('Length not known yet');
  });
});

describe('titleLabels', () => {
  it('keeps unique names and tells namesakes apart by year and format, then by id', () => {
    const named = (id: number, english: string, year: number, format = 'TV') => {
      const entry = testEntry({ id, year, format });
      return { ...entry, media: { ...entry.media, title: { romaji: null, english } } };
    };
    const labels = titleLabels([
      named(1, 'Solo', 2020),
      named(2, 'Twin', 2020),
      named(3, 'Twin', 2021, 'MOVIE'),
      named(4, 'Same', 2022),
      named(5, 'Same', 2022),
    ]);
    expect([...labels.values()]).toEqual([
      'Solo',
      'Twin (2020, TV)',
      'Twin (2021, Movie)',
      'Same (2022, TV) #4',
      'Same (2022, TV) #5',
    ]);
  });
});

describe('labels', () => {
  it('shows episodes, a "+" when a count is unknown, and the time when known', () => {
    expect(lengthLabel(suggestion({ episodes: 1, minutes: 110 }))).toBe('1 episode · about 2 h');
    expect(lengthLabel(suggestion({ episodes: 3, minutes: 72 }))).toBe('3 episodes · about 72 min');
    expect(lengthLabel(suggestion({ episodes: 37, episodesKnown: false, minutes: null }))).toBe('37+ episodes');
    expect(dayLabel(new Date(Date.UTC(2027, 10, 1)))).toBe('1 Nov 2027');
  });
});

describe('watchOrder', () => {
  const part = (mediaId: number, missing = false): PlanPiece => ({
    mediaId,
    title: { romaji: `Part ${mediaId}`, english: null },
    format: 'MOVIE',
    episodes: 1,
    rewatch: false,
    missing,
    role: 'main',
    marked: false,
  });

  it('lists every piece up to the last one in the list, gaps included, and only counts the missing ones after it', () => {
    const s = suggestion({
      entry: testEntry({ id: 3 }),
      plan: [part(1, true), part(3), part(4, true), part(5), part(6, true), part(7, true)],
    });
    const order = watchOrder(s);
    expect(order.pieces.map((p) => p.mediaId)).toEqual([1, 3, 4, 5]);
    expect(order.moreMissing).toBe(2);
  });

  it('shows the whole plan when nothing is missing', () => {
    const s = suggestion({ entry: testEntry({ id: 1 }), plan: [part(1), part(2)] });
    expect(watchOrder(s)).toEqual({ pieces: s.plan, moreMissing: 0 });
  });
});
