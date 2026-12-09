import { testEntry } from '../next/test-entries';

import { backlog, backlogLabel, episodesLeft, paceLabel, timeLabel, watchPace } from './backlog';

describe('backlog (B4.2)', () => {
  it('counts the episodes after the progress, in every tab, as What next does', () => {
    expect(episodesLeft(testEntry({ id: 1, status: 'CURRENT', episodes: 12, progress: 5 }))).toBe(7);
    expect(episodesLeft(testEntry({ id: 2, status: 'PLANNING', episodes: 24 }))).toBe(24);
    expect(episodesLeft(testEntry({ id: 5, status: 'PLANNING', episodes: 24, progress: 4 }))).toBe(20);
    expect(episodesLeft(testEntry({ id: 3, status: 'CURRENT', episodes: 12, progress: 14 }))).toBe(0);
    expect(episodesLeft(testEntry({ id: 4, status: 'CURRENT', episodes: null, progress: 3 }))).toBeNull();
  });

  it('adds episodes and minutes from each anime’s own episode length', () => {
    const totals = backlog([
      testEntry({ id: 1, episodes: 12, duration: 24 }),
      testEntry({ id: 2, status: 'CURRENT', episodes: 26, progress: 6, duration: 23 }),
      testEntry({ id: 3, format: 'MOVIE', episodes: 1, duration: 120 }),
    ]);
    expect(totals).toEqual({ episodes: 33, minutes: 12 * 24 + 20 * 23 + 120, known: true });
    expect(backlogLabel(totals)).toBe('33 episodes left · about 14 h');
  });

  it('says "+" when an anime has no episode count or no episode length yet, and counts the rest', () => {
    const noCount = backlog([testEntry({ id: 1, episodes: 12 }), testEntry({ id: 2, episodes: null })]);
    expect(noCount).toEqual({ episodes: 12, minutes: 288, known: false });
    expect(backlogLabel(noCount)).toBe('12+ episodes left · about 5 h');
    const noLength = backlog([testEntry({ id: 1, episodes: 12 }), testEntry({ id: 2, episodes: 1, duration: null })]);
    expect(noLength).toEqual({ episodes: 13, minutes: 288, known: false });
    // A length that is missing on an anime with nothing left changes nothing.
    expect(backlog([testEntry({ id: 1, status: 'CURRENT', episodes: 3, progress: 3, duration: null })]).known).toBe(
      true,
    );
  });

  it('says so when nothing is left, or nothing is known yet', () => {
    expect(backlogLabel(backlog([]))).toBe('Nothing left to watch');
    expect(backlogLabel(backlog([testEntry({ id: 1, episodes: null })]))).toBe('Length not known yet');
    expect(backlogLabel({ episodes: 1, minutes: 24, known: true })).toBe('1 episode left · about 24 min');
    expect(backlogLabel({ episodes: 1, minutes: 24, known: false })).toBe('1+ episodes left · about 24 min');
  });

  it('shows minutes, then hours, then days of watching without a stop', () => {
    expect(timeLabel(89)).toBe('89 min');
    expect(timeLabel(90)).toBe('2 h');
    expect(timeLabel(47 * 60)).toBe('47 h');
    expect(timeLabel(48 * 60)).toBe('2 days');
    expect(timeLabel(942 * 24)).toBe('16 days');
    expect(backlogLabel({ episodes: 1240, minutes: 1240 * 24, known: true })).toBe(
      '1,240 episodes left · about 21 days',
    );
  });
});

describe('watch pace (B4.2, decision 2)', () => {
  const now = new Date(2026, 11, 9, 18).getTime();

  it('counts every episode of the anime finished in the last 12 months, by the day they were finished', () => {
    const entries = [
      testEntry({ id: 1, status: 'COMPLETED', episodes: 500, completed: [2026, 12, 9] }),
      testEntry({ id: 2, status: 'COMPLETED', episodes: 230, completed: [2025, 12, 10] }),
      // A year and a day ago, in the future, without a day, or not finished: left out.
      testEntry({ id: 3, status: 'COMPLETED', episodes: 1000, completed: [2025, 12, 9] }),
      testEntry({ id: 4, status: 'COMPLETED', episodes: 1000, completed: [2026, 12, 10] }),
      testEntry({ id: 5, status: 'COMPLETED', episodes: 1000, completed: [2026, 11] }),
      testEntry({ id: 6, status: 'REPEATING', episodes: 1000, completed: [2026, 6, 1] }),
      testEntry({ id: 7, status: 'COMPLETED', episodes: null, completed: [2026, 6, 1] }),
    ];
    expect(watchPace(entries, now)).toBe(730 / 365);
  });

  it('has no pace when nothing was finished in the last 12 months', () => {
    expect(watchPace([testEntry({ id: 1, status: 'COMPLETED', completed: [2024, 1, 1] })], now)).toBeNull();
    expect(watchPace([], now)).toBeNull();
  });

  it('says when the episodes left could be done, by month', () => {
    expect(paceLabel(942, 2.7, now)).toBe('At your pace, about 2.7 a day: done around Nov 2027');
    expect(paceLabel(30, 2, now)).toBe('At your pace, about 2 a day: done around Dec 2026');
    expect(paceLabel(30, 3 / 7, now)).toBe('At your pace, about 3 a week: done around Feb 2027');
    expect(paceLabel(30, 2 / 30, now)).toBe('At your pace, about 2 a month: done around Mar 2028');
  });

  it('says nothing with no pace or nothing left', () => {
    expect(paceLabel(942, null, now)).toBeNull();
    expect(paceLabel(0, 2.7, now)).toBeNull();
  });

  it('gives no date under one episode a month, rather than "1 a month" and a year centuries away (review of #24)', () => {
    // One movie finished in 12 months.
    expect(paceLabel(942, 1 / 365, now)).toBeNull();
    expect(paceLabel(942, 11 / 365, now)).toBeNull();
    expect(paceLabel(12, 12 / 365, now)).toBe('At your pace, about 1 a month: done around Dec 2027');
  });
});
