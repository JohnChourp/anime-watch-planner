import type { ListEntry, Relation } from './anilist-list';
import { groupFranchises } from './franchise';

const date = (year: number, month = 1) => ({ year, month, day: 1 });

const related = (id: number, type: string, year: number, extra: Partial<Relation['media']> = {}): Relation => ({
  type,
  media: {
    id,
    title: { romaji: `Anime ${id}`, english: null },
    format: 'TV',
    status: 'FINISHED',
    episodes: 12,
    startDate: date(year),
    ...extra,
  },
});

const entry = (id: number, year: number | null, relations?: Relation[]): ListEntry => ({
  id: id * 100,
  status: 'PLANNING',
  progress: 0,
  score: 0,
  repeat: 0,
  updatedAt: 1,
  media: {
    id,
    title: { romaji: `Anime ${id}`, english: null },
    cover: null,
    format: 'TV',
    episodes: 12,
    status: 'FINISHED',
    season: null,
    seasonYear: year,
    nextEpisode: null,
    startDate: year ? date(year) : null,
    relations,
  },
});

/** The same entry as another format (a movie, an OVA): its relations stay. */
const as = (listed: ListEntry, format: string): ListEntry => ({ ...listed, media: { ...listed.media, format } });

const order = (entries: ListEntry[]) =>
  groupFranchises(entries).map((group) => group.items.map((item) => (item.entry ? item.mediaId : `-${item.mediaId}`)));

describe('groupFranchises', () => {
  it('puts seasons of one franchise together, in sequel order, apart from other shows', () => {
    const entries = [
      entry(3, 2015, [related(2, 'PREQUEL', 2013)]),
      entry(9, 2020, []),
      entry(2, 2013, [related(3, 'SEQUEL', 2015)]),
    ];
    expect(order(entries)).toEqual([[2, 3], [9]]);
  });

  it('follows SEQUEL even when the sequel aired first (dates only decide what the relations do not)', () => {
    const entries = [entry(1, 2020, [related(2, 'SEQUEL', 2010)]), entry(2, 2010)];
    expect(order(entries)).toEqual([[1, 2]]);
  });

  it('joins season 1 and 3 through a season 2 the list does not have, and shows it as missing', () => {
    const entries = [entry(1, 2010, [related(2, 'SEQUEL', 2012)]), entry(3, 2014, [related(2, 'PREQUEL', 2012)])];
    expect(order(entries)).toEqual([[1, '-2', 3]]);
    expect(groupFranchises(entries)[0].items.map((item) => item.position)).toEqual([1, 2, 3]);
  });

  it('puts a side story after its parent and a recap after what it summarises, and marks it as recap', () => {
    const entries = [
      entry(1, 2013, [related(5, 'SIDE_STORY', 2012), related(6, 'SUMMARY', 2012), related(7, 'SEQUEL', 2017)]),
      entry(7, 2017, [related(1, 'PREQUEL', 2013)]),
      entry(8, 2011, [related(7, 'PARENT', 2017)]),
    ];
    const [group] = groupFranchises(entries);
    expect(group.items.map((item) => item.mediaId)).toEqual([1, 5, 6, 7, 8]);
    expect(group.items.filter((item) => item.recap).map((item) => item.mediaId)).toEqual([6]);
  });

  it('gives movies, OVAs and specials a role from AniList, and TV seasons none (task 5.9)', () => {
    const movie = (id: number, type: string) => related(id, type, 2016, { format: 'MOVIE' });
    const entries = [
      entry(1, 2013, [movie(2, 'SEQUEL'), movie(3, 'SIDE_STORY'), movie(4, 'COMPILATION'), related(9, 'SEQUEL', 2018)]),
      as(entry(5, 2014, [related(1, 'PARENT', 2013)]), 'OVA'),
      as(entry(6, 2015, [related(1, 'CONTAINS', 2013)]), 'SPECIAL'),
      as(entry(7, 2015, [related(1, 'OTHER', 2013)]), 'ONA'),
      as(entry(8, 2019, [related(9, 'PREQUEL', 2018), related(1, 'SIDE_STORY', 2013)]), 'MOVIE'),
    ];
    const roles = Object.fromEntries(
      groupFranchises(entries).flatMap((group) => group.items.map((item) => [item.mediaId, item.role])),
    );
    expect(roles).toEqual({
      1: null,
      2: 'main',
      3: 'side',
      4: 'recap',
      5: 'side',
      6: 'recap',
      7: 'uncertain',
      8: 'main',
      9: null,
    });
  });

  it('puts compilations after what they contain, by date, and counts them as recaps', () => {
    const entries = [entry(1, 2013, [related(4, 'COMPILATION', 2012)]), entry(6, 2011, [related(1, 'CONTAINS', 2013)])];
    const [group] = groupFranchises(entries);
    expect(group.items.map((item) => item.mediaId)).toEqual([1, 6, 4]);
    expect(group.items.filter((item) => item.recap).map((item) => item.mediaId)).toEqual([6, 4]);
  });

  it('keeps spin-offs, remakes, cameos and other links as separate franchises', () => {
    const links = ['SPIN_OFF', 'ALTERNATIVE', 'CHARACTER', 'OTHER'].map((type, i) => related(10 + i, type, 2020));
    expect(order([entry(1, 2010, links), entry(10, 2020), entry(11, 2020)])).toEqual([[1], [10], [11]]);
  });

  it('does not show anime that cannot be watched yet as missing', () => {
    const entries = [
      entry(1, 2010, [
        related(2, 'SEQUEL', 2030, { status: 'NOT_YET_RELEASED' }),
        related(3, 'SIDE_STORY', 2011, { status: 'CANCELLED' }),
      ]),
    ];
    expect(order(entries)).toEqual([[1]]);
  });

  it('still keeps a list entry that has not aired yet', () => {
    const upcoming = { ...entry(2, 2030, [related(1, 'PREQUEL', 2010)]) };
    upcoming.media = { ...upcoming.media, status: 'NOT_YET_RELEASED' };
    expect(order([entry(1, 2010), upcoming])).toEqual([[1, 2]]);
  });

  it('never stops on a loop in the data: the earliest remaining piece goes next', () => {
    const entries = [
      entry(1, 2010, [related(2, 'SEQUEL', 2012)]),
      entry(2, 2012, [related(3, 'SEQUEL', 2014)]),
      entry(3, 2014, [related(1, 'SEQUEL', 2010)]),
    ];
    expect(order(entries)).toEqual([[1, 2, 3]]);
  });

  it('leaves entries without relations (an older cache) on their own, and unknown dates last', () => {
    const broken = entry(4, 2001);
    broken.media = { ...broken.media, relations: 'bad' as unknown as Relation[] };
    expect(order([entry(1, null), entry(2, 2005), broken])).toEqual([[1], [2], [4]]);
    expect(order([entry(1, 2010, [related(2, 'SIDE_STORY', 0), related(3, 'SIDE_STORY', 2011)])])).toEqual([
      [1, '-3', '-2'],
    ]);
  });

  it('ignores broken relations from a damaged file instead of failing on a missing title', () => {
    const bad = [
      { type: 'SEQUEL', media: { ...related(2, 'SEQUEL', 2012).media, title: null } },
      { type: 7, media: related(3, 'SEQUEL', 2012).media },
      { type: 'SEQUEL', media: { ...related(4, 'SEQUEL', 2012).media, startDate: 'soon' } },
      null,
    ] as unknown as Relation[];
    const broken = entry(1, 2010, bad);
    broken.media = { ...broken.media, startDate: 'x' as never };
    const groups = groupFranchises([broken]);
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map((item) => item.mediaId)).toEqual([1]);
    const odd = related(5, 'SIDE_STORY', 2011, { startDate: { year: 2011, month: 'x' as never, day: null } });
    expect(order([entry(1, 2010, [odd, related(6, 'SIDE_STORY', 2012)])])).toEqual([[1, '-5', '-6']]);
  });

  it('keys a group by its smallest listed media id, so the key survives a missing piece being added', () => {
    const entries = [entry(5, 2010, [related(1, 'PREQUEL', 2005)]), entry(7, 2015, [related(5, 'PREQUEL', 2010)])];
    expect(groupFranchises(entries)[0].key).toBe(5);
  });
});
