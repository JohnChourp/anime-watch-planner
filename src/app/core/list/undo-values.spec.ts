import type { ListEntry } from './anilist-list';
import { changeLabel, sameValues, valuesBefore, type SavedWrite } from './undo-values';

/** What Undo puts back (B1.6). */
describe('valuesBefore', () => {
  const day = (day: number) => ({ year: 2026, month: 12, day });
  const none = { year: null, month: null, day: null };
  const entry = (values: Partial<ListEntry> = {}) =>
    ({
      id: 1,
      status: 'CURRENT',
      progress: 9,
      score: 0,
      repeat: 0,
      startedAt: day(1),
      completedAt: none,
      updatedAt: 50,
      media: { id: 101, episodes: 12 },
      ...values,
    }) as ListEntry;
  const write = (before: Partial<ListEntry>, after: Partial<ListEntry>, sent: SavedWrite['sent'] = 'progress') => ({
    before: entry(before),
    after: entry({ ...before, ...after, updatedAt: 60 }),
    sent,
  });

  it('is every value the change altered, and no other', () => {
    expect(valuesBefore([write({}, { progress: 10 })], 9)).toEqual({ progress: 9 });
    expect(valuesBefore([write({ score: 6 }, { score: 8 }, 'score')])).toEqual({ score: 6 });
    expect(valuesBefore([write({}, { progress: 10, startedAt: day(25) })], 9)).toEqual({
      progress: 9,
      startedAt: day(1),
    });
  });

  it('is the dates and the rewatches too when a status goes back, as AniList fills them in with one', () => {
    const rest = { repeat: 0, startedAt: day(1), completedAt: none };
    expect(valuesBefore([write({}, { status: 'PAUSED' }, 'status')])).toEqual({ status: 'CURRENT', ...rest });
    expect(valuesBefore([write({}, { status: 'COMPLETED', progress: 12, completedAt: day(25) }, 'status')])).toEqual({
      status: 'CURRENT',
      progress: 9,
      ...rest,
    });
    const finished = { status: 'COMPLETED' as const, progress: 12, repeat: 1, completedAt: day(2) };
    expect(valuesBefore([write(finished, { status: 'DROPPED' }, 'status')])).toEqual({
      status: 'COMPLETED',
      repeat: 1,
      startedAt: day(1),
      completedAt: day(2),
    });
  });

  it('is nothing when the change altered nothing the user can see', () => {
    expect(valuesBefore([write({}, {})], 9)).toBeNull();
    expect(valuesBefore([write({}, { completedAt: day(25) }, 'status')])).toBeNull();
  });

  it('takes "Completed" and its score as one change', () => {
    const completed = write({ progress: 11 }, { progress: 12, status: 'COMPLETED', completedAt: day(25) });
    const scored = { before: completed.after, after: { ...completed.after, score: 8 }, sent: 'score' as const };
    expect(valuesBefore([completed, scored], 11)).toEqual({
      progress: 11,
      status: 'CURRENT',
      repeat: 0,
      startedAt: day(1),
      completedAt: none,
      score: 0,
    });
    expect(changeLabel(scored, valuesBefore([completed, scored], 11)!)).toBe('Moved to Completed · Score 8');
  });

  it('leaves alone what the reply shows as changed elsewhere', () => {
    expect(valuesBefore([write({ score: 6 }, { progress: 10, score: 9 })], 9)).toEqual({ progress: 9 });
    expect(valuesBefore([write({}, { score: 8, status: 'PAUSED', progress: 3 }, 'score')])).toEqual({ score: 0 });
  });

  it('after quick taps goes back by one and leaves the rest', () => {
    const planned = { status: 'PLANNING' as const, progress: 0, startedAt: none };
    const plus = write(planned, { status: 'CURRENT', progress: 2, startedAt: day(25) });
    expect(valuesBefore([plus], 1)).toEqual({ progress: 1 });
    expect(changeLabel(plus, { progress: 1 })).toBe('Episode 1 → 2');
    expect(valuesBefore([write({ progress: 10 }, { progress: 8 })], 9)).toEqual({ progress: 9 });
    // One tap goes back to the entry as it was, its start date too.
    expect(valuesBefore([write(planned, { status: 'CURRENT', progress: 1, startedAt: day(25) })], 0)).toEqual({
      progress: 0,
      status: 'PLANNING',
      repeat: 0,
      startedAt: none,
      completedAt: none,
    });
  });

  it('after quick taps that completed a title puts back what the completion changed, and keeps the start', () => {
    const rewatch = { status: 'REPEATING' as const, progress: 10, repeat: 1, startedAt: none, completedAt: day(2) };
    const done = { status: 'COMPLETED' as const, progress: 12, repeat: 2, startedAt: day(25), completedAt: day(25) };
    expect(valuesBefore([write(rewatch, done)], 11)).toEqual({
      progress: 11,
      status: 'REPEATING',
      repeat: 1,
      completedAt: day(2),
    });
  });

  it('back at the last episode takes the old status, dates and rewatch count along', () => {
    expect(valuesBefore([write({ progress: 12, startedAt: null }, { progress: 11 })], 12)).toEqual({
      progress: 12,
      status: 'CURRENT',
      repeat: 0,
      startedAt: null,
      completedAt: none,
    });
  });

  it('leaves out a date the device does not know', () => {
    const old = { startedAt: undefined, completedAt: undefined };
    const done = { status: 'COMPLETED' as const, progress: 12, startedAt: day(25), completedAt: day(25) };
    expect(valuesBefore([write(old, done)], 9)).toEqual({ progress: 9, status: 'CURRENT', repeat: 0 });
    expect(Object.keys(valuesBefore([write({ ...old, progress: 12 }, { progress: 11 })], 12)!)).toEqual([
      'progress',
      'status',
      'repeat',
    ]);
  });

  it('says what was done to a score', () => {
    const label = (before: number, after: number) => {
      const change = write({ score: before }, { score: after }, 'score');
      return changeLabel(change, valuesBefore([change])!);
    };
    expect([label(0, 8), label(6, 8), label(6, 0)]).toEqual(['Score 8', 'Score 6 → 8', 'Score removed']);
  });

  it('takes an empty date in any form as the same', () => {
    expect(sameValues(entry({ completedAt: null }), entry({ completedAt: none, updatedAt: 99 }))).toBe(true);
    expect(sameValues(entry(), entry({ startedAt: day(2) }))).toBe(false);
    expect(sameValues(entry(), entry({ repeat: 1 }))).toBe(false);
  });
});
