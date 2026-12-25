import { testEntry, type TestEntry } from '../next/test-entries';

import type { ListDate } from './anilist-list';
import {
  compareBy,
  filterChoices,
  filterLabel,
  isFiltering,
  matchesFilter,
  NO_FILTER,
  sortLabel,
  type ListFilter,
  type SortOrder,
} from './list-order';

const card = (spec: TestEntry, title = `Anime ${spec.id}`, startDate?: ListDate | null) => {
  const entry = testEntry(spec);
  if (startDate !== undefined) entry.media.startDate = startDate;
  return { entry, title };
};
const sorted = (cards: ReturnType<typeof card>[], order: SortOrder) =>
  [...cards].sort(compareBy(order)).map(({ entry }) => entry.media.id);
const day = (year: number | null, month: number | null = null, date: number | null = null): ListDate => ({
  year,
  month,
  day: date,
});

describe('the orders of a tab (B1.3)', () => {
  it('puts the last change first', () => {
    expect(
      sorted(
        [card({ id: 1, updatedAt: 10 }), card({ id: 2, updatedAt: 30 }), card({ id: 3, updatedAt: 20 })],
        'changed',
      ),
    ).toEqual([2, 3, 1]);
  });

  it('puts the highest score first, equal ones by title, and no score at the end', () => {
    const cards = [
      card({ id: 1 }),
      card({ id: 2, score: 8 }, 'Zeta'),
      card({ id: 3, score: 8 }, 'Alpha'),
      card({ id: 4, score: 8.5 }),
    ];
    expect(sorted(cards, 'score')).toEqual([4, 3, 2, 1]);
  });

  it('puts the newest air date first, a part of a date after the full ones of its month or year, and none last', () => {
    const cards = [
      card({ id: 1 }, 'a', null),
      card({ id: 2 }, 'b', day(2023)),
      card({ id: 3 }, 'c', day(2023, 4)),
      card({ id: 4 }, 'd', day(2023, 4, 1)),
      card({ id: 5 }, 'e', day(2023, 3, 31)),
      card({ id: 6 }, 'f', day(2022, 12, 31)),
      card({ id: 7 }, 'g', day(2027, 1, 5)),
      card({ id: 8 }, 'h', day(null, 5, 5)),
    ];
    expect(sorted(cards, 'aired')).toEqual([7, 4, 3, 5, 2, 6, 1, 8]);
  });

  it('says on the card the value it is sorted by, only as much as is known', () => {
    const label = (startDate: ListDate | null) => sortLabel(card({ id: 1 }, '', startDate).entry, 'aired');
    expect(label(day(2023, 10, 29))).toBe('Air date: 29 Oct 2023');
    expect(label(day(2023, 10))).toBe('Air date: Oct 2023');
    expect(label(day(2023))).toBe('Air date: 2023');
    expect(label(day(2023, null, 7))).toBe('Air date: 2023');
    expect(label(null)).toBe('Air date: not known');
    expect(sortLabel(testEntry({ id: 1, score: 8.5 }), 'score')).toBe('Your score: 8.5');
    expect(sortLabel(testEntry({ id: 1 }), 'score')).toBe('Your score: none');
    const updatedAt = new Date(2026, 11, 24, 12).getTime() / 1000;
    expect(sortLabel(testEntry({ id: 1, updatedAt }), 'changed')).toBe('Last change: 24 Dec 2026');
    expect(sortLabel(testEntry({ id: 1, updatedAt: 0 }), 'changed')).toBe('Last change: not known');
    expect(sortLabel(testEntry({ id: 1 }), 'title')).toBe('');
  });
});

describe('the filters of a tab (B1.3)', () => {
  const tv = testEntry({ id: 1, format: 'TV', genres: ['Comedy', 'Drama'], mediaStatus: 'RELEASING' });
  const movie = testEntry({ id: 2, format: 'MOVIE', genres: ['Drama'] });
  const ona = testEntry({ id: 3, format: 'ONA', genres: ['Action'] });
  const unknown = testEntry({ id: 4 });
  unknown.media.format = null;
  delete unknown.media.genres;
  const all = [tv, movie, ona, unknown];
  const shown = (filter: Partial<ListFilter>) =>
    all.filter((entry) => matchesFilter(entry, { ...NO_FILTER, ...filter })).map(({ media }) => media.id);

  it('shows any of the formats chosen, and narrows with airing now and the genre', () => {
    expect(shown({})).toEqual([1, 2, 3, 4]);
    expect(shown({ formats: ['TV', 'MOVIE'] })).toEqual([1, 2]);
    expect(shown({ airing: true })).toEqual([1]);
    expect(shown({ genre: 'Drama' })).toEqual([1, 2]);
    expect(shown({ formats: ['MOVIE', 'ONA'], genre: 'Drama' })).toEqual([2]);
    expect(shown({ formats: ['MOVIE'], airing: true })).toEqual([]);
  });

  it('offers what the anime have, and what is on even when none has it any more', () => {
    expect(filterChoices(all, NO_FILTER)).toEqual({
      formats: ['TV', 'MOVIE', 'ONA'],
      airing: true,
      genres: ['Action', 'Comedy', 'Drama'],
    });
    expect(filterChoices([movie], NO_FILTER)).toEqual({ formats: ['MOVIE'], airing: false, genres: ['Drama'] });
    expect(filterChoices([movie], { formats: ['OVA', 'SOMETHING_NEW'], airing: true, genre: 'Horror' })).toEqual({
      formats: ['MOVIE', 'OVA', 'SOMETHING_NEW'],
      airing: true,
      genres: ['Drama', 'Horror'],
    });
  });

  it('names what is on', () => {
    expect(isFiltering(NO_FILTER)).toBe(false);
    expect(isFiltering({ ...NO_FILTER, genre: 'Drama' })).toBe(true);
    expect(filterLabel({ formats: ['MOVIE', 'TV_SHORT'], airing: true, genre: 'Drama' })).toBe(
      'Movie, TV Short, Airing now, Drama',
    );
  });
});
