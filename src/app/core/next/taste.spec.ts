import { DEFAULT_RULE_SETTINGS } from './rule-settings';
import { addMonths, analyseTaste, tasteFit, toDate } from './taste';
import { testEntry } from './test-entries';

const now = new Date(Date.UTC(2026, 11, 5));

describe('analyseTaste', () => {
  it('IN-2: score 0 is "no score", never a low score', () => {
    const taste = analyseTaste(
      [
        testEntry({ id: 1, status: 'COMPLETED', score: 9, genres: ['Action'] }),
        testEntry({ id: 2, status: 'COMPLETED', score: 0, genres: ['Drama'] }),
      ],
      now,
      DEFAULT_RULE_SETTINGS,
    );
    expect(taste.mean).toBe(9);
    expect(taste.scored).toBe(1);
    expect(taste.genres.has('Drama')).toBe(false);
  });

  it('TA-1: finds the genres scored above and below the user average', () => {
    const taste = analyseTaste(
      [
        testEntry({ id: 1, status: 'COMPLETED', score: 10, genres: ['Action'] }),
        testEntry({ id: 2, status: 'COMPLETED', score: 10, genres: ['Action'] }),
        testEntry({ id: 3, status: 'COMPLETED', score: 6, genres: ['Romance'] }),
      ],
      now,
      DEFAULT_RULE_SETTINGS,
    );
    expect(taste.genres.get('Action')!.value).toBeGreaterThan(0);
    expect(taste.genres.get('Romance')!.value).toBeLessThan(0);
    expect(taste.genres.get('Action')!.titles).toBe(2);
  });

  it('TA-2: a score at or below the threshold weighs double', () => {
    const entries = [
      testEntry({ id: 1, status: 'COMPLETED', score: 10, genres: ['Drama'] }),
      testEntry({ id: 2, status: 'COMPLETED', score: 7, genres: ['Drama'] }),
    ];
    const withRule = analyseTaste(entries, now, DEFAULT_RULE_SETTINGS);
    const without = analyseTaste(entries, now, { ...DEFAULT_RULE_SETTINGS, lowScoreThreshold: 0 });
    expect(withRule.genres.get('Drama')!.mean).toBe(8); // (10 + 7·2) / 3
    expect(without.genres.get('Drama')!.mean).toBe(8.5);
  });

  it('TA-3: titles of the last months and rewatches weigh double', () => {
    const entries = [
      testEntry({ id: 1, status: 'COMPLETED', score: 10, genres: ['Drama'], completed: [2026, 11, 20] }),
      testEntry({ id: 2, status: 'COMPLETED', score: 8, genres: ['Drama'], completed: [2024, 1, 1] }),
      testEntry({ id: 3, status: 'COMPLETED', score: 8, genres: ['Comedy'], repeat: 1, completed: [2020, 1, 1] }),
      testEntry({ id: 4, status: 'COMPLETED', score: 10, genres: ['Comedy'], completed: [2020, 1, 1] }),
    ];
    const taste = analyseTaste(entries, now, DEFAULT_RULE_SETTINGS);
    expect(taste.genres.get('Drama')!.mean).toBeCloseTo(28 / 3); // (10·2 + 8) / 3
    expect(taste.genres.get('Comedy')!.mean).toBeCloseTo(26 / 3); // (8·2 + 10) / 3
  });

  it('a tag counts by its rank, and one title is only part of a taste', () => {
    const taste = analyseTaste(
      [
        testEntry({ id: 1, status: 'COMPLETED', score: 10, tags: [{ name: 'Time Skip', rank: 50 }] }),
        testEntry({ id: 2, status: 'COMPLETED', score: 6 }),
      ],
      now,
      DEFAULT_RULE_SETTINGS,
    );
    const tag = taste.tags.get('Time Skip')!;
    expect(tag.mean).toBe(10);
    // deviation 2, weight 0.5: shrunk by 0.5 / 3.5
    expect(tag.value).toBeCloseTo(2 * (0.5 / 3.5));
  });
});

describe('tasteFit', () => {
  const taste = analyseTaste(
    [
      testEntry({ id: 1, status: 'COMPLETED', score: 10, genres: ['Action'], tags: [{ name: 'Gore', rank: 80 }] }),
      testEntry({ id: 2, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 3, status: 'COMPLETED', score: 5, genres: ['Romance'] }),
    ],
    now,
    DEFAULT_RULE_SETTINGS,
  );

  it('fits an anime of liked genres above one of disliked genres', () => {
    const liked = tasteFit(testEntry({ id: 9, genres: ['Action'] }).media, taste);
    const disliked = tasteFit(testEntry({ id: 10, genres: ['Romance'] }).media, taste);
    expect(liked.value).toBeGreaterThan(0);
    expect(disliked.value).toBeLessThan(0);
    expect(liked.matches.map((m) => m.name)).toEqual(['Action']);
  });

  it('a tag on fewer than 3 scored titles does not count in the fit', () => {
    const fit = tasteFit(testEntry({ id: 9, tags: [{ name: 'Gore', rank: 80 }] }).media, taste);
    expect(taste.tags.get('Gore')?.titles).toBe(1);
    expect(fit).toEqual({ value: 0, matches: [] });
  });

  it('a genre the user never scored is neutral', () => {
    expect(tasteFit(testEntry({ id: 9, genres: ['Sports'] }).media, taste)).toEqual({ value: 0, matches: [] });
  });
});

describe('dates', () => {
  it('a missing month or day takes the first or last possible day', () => {
    expect(toDate({ year: 2025, month: null, day: null }, 'end')).toEqual(new Date(Date.UTC(2025, 11, 31)));
    expect(toDate({ year: 2025, month: 2, day: null }, 'end')).toEqual(new Date(Date.UTC(2025, 1, 28)));
    expect(toDate({ year: 2025, month: 2, day: null }, 'start')).toEqual(new Date(Date.UTC(2025, 1, 1)));
    expect(toDate({ year: null, month: 2, day: 3 }, 'end')).toBeNull();
  });

  it('adds calendar months, keeping the last day of a shorter month', () => {
    expect(addMonths(new Date(Date.UTC(2024, 0, 31)), 1)).toEqual(new Date(Date.UTC(2024, 1, 29)));
    expect(addMonths(new Date(Date.UTC(2025, 10, 1)), 24)).toEqual(new Date(Date.UTC(2027, 10, 1)));
  });
});
