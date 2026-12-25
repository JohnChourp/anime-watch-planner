import type { ListDate, ListEntry } from './anilist-list';

/**
 * The orders and filters of a tab (B1.3, ClickUp 1amndjnuf7t). All of it from the list on the device: no AniList call.
 */

/** The four orders (decision Β1), as the sheet shows them. Title is the default. */
export const SORT_CHOICES = [
  { value: 'title', label: 'Title' },
  { value: 'changed', label: 'Last change' },
  { value: 'score', label: 'Your score' },
  { value: 'aired', label: 'Air date' },
] as const;
export type SortOrder = (typeof SORT_CHOICES)[number]['value'];

/** What a tab shows (decision Γ1): any of these formats, and airing now, and this genre. Empty parts let all through. */
export interface ListFilter {
  formats: readonly string[];
  airing: boolean;
  genre: string | null;
}
export const NO_FILTER: ListFilter = { formats: [], airing: false, genre: null };

/** AniList's formats, in the order of their chips. */
const FORMATS: Readonly<Record<string, string>> = {
  TV: 'TV',
  TV_SHORT: 'TV Short',
  MOVIE: 'Movie',
  SPECIAL: 'Special',
  OVA: 'OVA',
  ONA: 'ONA',
  MUSIC: 'Music',
};

export function formatLabel(format: string): string {
  return FORMATS[format] ?? format.replaceAll('_', ' ');
}

export function isFiltering(filter: ListFilter): boolean {
  return filter.formats.length > 0 || filter.airing || filter.genre !== null;
}

/** An anime with no format yet shows only without a format filter. */
export function matchesFilter({ media }: ListEntry, { formats, airing, genre }: ListFilter): boolean {
  return (
    (!formats.length || (media.format !== null && formats.includes(media.format))) &&
    (!airing || isAiring(media)) &&
    (genre === null || !!media.genres?.includes(genre))
  );
}

/** "TV, Movie, Airing now, Comedy": what the filter lets through. */
export function filterLabel({ formats, airing, genre }: ListFilter): string {
  return [...formats.map(formatLabel), airing ? 'Airing now' : '', genre ?? ''].filter(Boolean).join(', ');
}

/** What there is to choose among these anime. A filter that is on is always offered, so it can be turned off. */
export function filterChoices(
  entries: readonly ListEntry[],
  on: ListFilter,
): { formats: string[]; airing: boolean; genres: string[] } {
  const formats = new Set(on.formats);
  const genres = new Set(on.genre === null ? [] : [on.genre]);
  for (const { media } of entries) {
    if (media.format) formats.add(media.format);
    for (const genre of media.genres ?? []) genres.add(genre);
  }
  const known = Object.keys(FORMATS);
  const place = (format: string) => (known.includes(format) ? known.indexOf(format) : known.length);
  return {
    formats: [...formats].sort((a, b) => place(a) - place(b) || a.localeCompare(b)),
    airing: on.airing || entries.some(({ media }) => isAiring(media)),
    genres: [...genres].sort((a, b) => a.localeCompare(b)),
  };
}

/** A card as far as its place goes. */
interface Sortable {
  entry: ListEntry;
  title: string;
}

/** The largest value first, what has none last, and equal values by title. */
export function compareBy(order: SortOrder): (a: Sortable, b: Sortable) => number {
  return (a, b) =>
    sortValue(b.entry, order) - sortValue(a.entry, order) || a.title.localeCompare(b.title) || a.entry.id - b.entry.id;
}

/** The value a card is sorted by, as the card says it; nothing in title order. */
export function sortLabel(entry: ListEntry, order: SortOrder): string {
  switch (order) {
    case 'changed':
      return `Last change: ${entry.updatedAt > 0 ? dateLabel(new Date(entry.updatedAt * 1000)) : 'not known'}`;
    case 'score':
      return `Your score: ${entry.score > 0 ? entry.score : 'none'}`;
    case 'aired':
      return `Air date: ${airedLabel(entry.media.startDate) ?? 'not known'}`;
    default:
      return '';
  }
}

function sortValue(entry: ListEntry, order: SortOrder): number {
  switch (order) {
    case 'changed':
      return entry.updatedAt;
    case 'score':
      return entry.score;
    case 'aired': {
      // An unknown day or month counts as 0, so it comes after the full dates of its month or year.
      const [year, month, day] = parts(entry.media.startDate);
      return year * 10_000 + month * 100 + day;
    }
    default:
      return 0;
  }
}

/** "29 Sep 2023", "Sep 2023" or "2023": only what AniList knows. */
export function airedLabel(date: ListDate | null | undefined): string | null {
  const [year, month, day] = parts(date);
  if (!year) return null;
  if (!month) return `${year}`;
  return dateLabel(new Date(year, month - 1, day || 1), !!day);
}

/** Year, month and day, 0 for what is not known; a day without its month says nothing. */
function parts(date: ListDate | null | undefined): [number, number, number] {
  const part = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : 0);
  const year = part(date?.year);
  const month = year && part(date?.month);
  return [year, month, month && part(date?.day)];
}

function dateLabel(date: Date, withDay = true): string {
  return date.toLocaleDateString('en-GB', {
    ...(withDay ? { day: 'numeric' as const } : {}),
    month: 'short',
    year: 'numeric',
  });
}

function isAiring({ status }: ListEntry['media']): boolean {
  return status === 'RELEASING';
}
