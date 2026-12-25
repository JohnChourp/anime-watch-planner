import type { ListDate, ListStatus } from '../list/anilist-list';

import { demoCover, type Scene } from './demo-cover';

/**
 * The demo's anime (6.4 Β): made up for this app, so they belong to nobody and none of them is on AniList (searched
 * 2026-12-25). In the shape AniList answers, with dates counted back from today, so the rules always have the same to say.
 */
export interface DemoMedia {
  id: number;
  isAdult: false;
  type: 'ANIME';
  format: string;
  episodes: number;
  status: string;
  season: null;
  seasonYear: number | null;
  title: { romaji: null; english: string };
  coverImage: { large: string };
  nextAiringEpisode: { episode: number; airingAt: number } | null;
  startDate: ListDate;
  relations: { edges: { relationType: string; node: Omit<DemoMedia, 'relations'> }[] };
  genres: string[];
  tags: { name: string; rank: number }[];
  averageScore: number;
  duration: number;
}

export interface DemoEntry {
  id: number;
  status: ListStatus;
  progress: number;
  score: number;
  repeat: number;
  /** Seconds, as AniList counts. */
  updatedAt: number;
  startedAt: ListDate | null;
  completedAt: ListDate | null;
  media: DemoMedia;
}

/**
 * Above the 32 bits of AniList's ids, so a demo anime can never stand for a real one: AniList refuses such an id.
 */
const FIRST_ID = 9_000_000_000;
const DAY = 86_400_000;
const YEAR = 365;

export function listDate(time: number): ListDate {
  const date = new Date(time);
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
}

type Cover = [Scene, number];
interface Details {
  format?: string;
  episodes?: number;
  minutes?: number;
  /** Days since it started; negative: still to come. */
  aired: number;
  status?: string;
  /** The next episode and the hours until it airs. */
  next?: [number, number];
  tags?: string[];
}

/** Every anime the demo knows, by id: those in its list and the few that only its search finds. */
export function demoMedia(now: number): Map<number, DemoMedia> {
  const all = new Map<number, DemoMedia>();
  const add = (id: number, title: string, cover: Cover, average: number, genres: string[], more: Details) => {
    const startDate = listDate(now - more.aired * DAY);
    all.set(FIRST_ID + id, {
      id: FIRST_ID + id,
      isAdult: false,
      type: 'ANIME',
      format: more.format ?? 'TV',
      episodes: more.episodes ?? 12,
      status: more.status ?? 'FINISHED',
      season: null,
      seasonYear: startDate.year,
      title: { romaji: null, english: title },
      coverImage: { large: demoCover(...cover) },
      nextAiringEpisode: more.next
        ? { episode: more.next[0], airingAt: Math.round((now + more.next[1] * 3_600_000) / 1000) }
        : null,
      startDate,
      relations: { edges: [] },
      genres,
      tags: (more.tags ?? []).map((name) => ({ name, rank: 85 })),
      averageScore: average,
      duration: more.minutes ?? 24,
    });
  };
  const harbor = ['Adventure', 'Mystery', 'Drama'];
  add(1, 'Lantern Harbor', ['sea', 210], 84, harbor, { aired: 5 * YEAR, tags: ['Ships', 'Found Family'] });
  add(2, 'Lantern Harbor: The Long Tide', ['sea', 235], 86, harbor, { aired: 200, tags: ['Ships', 'Found Family'] });
  add(3, 'Lantern Harbor: Recollections', ['sea', 190], 68, harbor, {
    format: 'MOVIE',
    episodes: 1,
    minutes: 95,
    aired: 4 * YEAR,
  });
  add(4, 'Lantern Harbor: Harbor Lights', ['sea', 260], 75, harbor, { format: 'OVA', episodes: 2, aired: 4 * YEAR });
  const satellites = ['Sci-Fi', 'Drama'];
  add(5, 'Paper Satellites', ['space', 265], 82, satellites, { episodes: 24, aired: 2 * YEAR, tags: ['Space'] });
  add(6, 'Paper Satellites: Second Orbit', ['space', 285], 83, satellites, { aired: 120, tags: ['Space'] });
  add(7, 'Moss Kingdom Couriers', ['forest', 120], 80, ['Adventure', 'Fantasy'], {
    episodes: 13,
    aired: 300,
    tags: ['Travel'],
  });
  add(8, 'Midnight Ramen Detectives', ['city', 340], 78, ['Comedy', 'Mystery'], {
    aired: 47,
    status: 'RELEASING',
    next: [8, 52],
    tags: ['Food', 'Detective'],
  });
  add(9, 'Clockwork Orchard', ['forest', 60], 85, ['Fantasy', 'Mystery'], {
    episodes: 26,
    aired: 3 * YEAR,
    tags: ['Steampunk'],
  });
  add(10, 'The Last Tram to Hoshimi', ['city', 230], 88, ['Drama', 'Slice of Life'], {
    format: 'MOVIE',
    episodes: 1,
    minutes: 108,
    aired: 2 * YEAR,
    tags: ['Travel'],
  });
  add(11, 'Tidal String Quartet', ['music', 200], 79, ['Music', 'Slice of Life'], { aired: YEAR, tags: ['Band'] });
  add(12, 'Iron Petal Academy', ['peaks', 320], 71, ['Action', 'Sci-Fi'], { episodes: 24, aired: 4 * YEAR });
  add(13, 'Dungeon Bakery Daily', ['peaks', 30], 66, ['Comedy', 'Fantasy'], { aired: 500, tags: ['Food'] });
  add(14, 'Skyline Botanist', ['city', 150], 81, ['Slice of Life', 'Drama'], { aired: 600, tags: ['Work'] });
  add(15, 'Zero Gravity Postman', ['space', 220], 77, ['Sci-Fi', 'Adventure'], {
    episodes: 25,
    aired: 6 * YEAR,
    tags: ['Space', 'Travel'],
  });
  add(16, 'Snowfall Protocol', ['peaks', 215], 87, ['Mystery', 'Sci-Fi'], { aired: 3 * YEAR, tags: ['Detective'] });
  add(17, 'Foxfire Observatory', ['space', 20], 74, ['Fantasy', 'Mystery'], {
    aired: -90,
    status: 'NOT_YET_RELEASED',
  });
  add(18, 'Umbrella Samurai', ['peaks', 0], 70, ['Action', 'Comedy'], { aired: 7 * YEAR });
  add(19, 'Island of Small Gods', ['sea', 160], 83, ['Fantasy', 'Adventure'], {
    format: 'MOVIE',
    episodes: 1,
    minutes: 121,
    aired: 3 * YEAR,
    tags: ['Found Family'],
  });
  add(20, 'Neon Kite Club', ['city', 300], 76, ['Slice of Life', 'Comedy'], { aired: 400, tags: ['School Club'] });
  add(21, 'Violet Engine', ['space', 280], 80, ['Sci-Fi', 'Action'], { aired: 800 });
  add(22, "The Cartographer's Daughter", ['peaks', 40], 82, ['Adventure', 'Drama'], { episodes: 24, aired: 900 });
  add(23, 'Thunder Mochi', ['music', 45], 72, ['Comedy', 'Slice of Life'], { aired: 700, minutes: 12 });
  add(24, 'Quiet Planet Radio', ['music', 260], 84, ['Sci-Fi', 'Slice of Life'], { aired: 1000 });

  const link = (from: number, relationType: string, to: number, back: string) => {
    const [a, b] = [all.get(FIRST_ID + from)!, all.get(FIRST_ID + to)!];
    a.relations.edges.push({ relationType, node: withoutRelations(b) });
    b.relations.edges.push({ relationType: back, node: withoutRelations(a) });
  };
  link(1, 'SEQUEL', 2, 'PREQUEL');
  link(1, 'SUMMARY', 3, 'PARENT');
  link(1, 'SIDE_STORY', 4, 'PARENT');
  link(5, 'SEQUEL', 6, 'PREQUEL');
  return all;
}

function withoutRelations({ relations: _, ...media }: DemoMedia): Omit<DemoMedia, 'relations'> {
  return media;
}

/** The demo's list as it is each time the demo opens. */
export function demoEntries(now: number, media: Map<number, DemoMedia>): DemoEntry[] {
  const entry = (
    id: number,
    status: ListStatus,
    progress = 0,
    score = 0,
    /** Days since the user started and finished it. */
    started: number | null = null,
    finished: number | null = null,
  ): DemoEntry => ({
    id: FIRST_ID + 1000 + id,
    status,
    progress,
    score,
    repeat: 0,
    updatedAt: Math.round((now - (finished ?? started ?? 30) * DAY) / 1000) - id,
    startedAt: started === null ? null : listDate(now - started * DAY),
    completedAt: finished === null ? null : listDate(now - finished * DAY),
    media: media.get(FIRST_ID + id)!,
  });
  return [
    entry(1, 'COMPLETED', 12, 9, 1130, 1110),
    entry(2, 'PLANNING'),
    entry(3, 'PLANNING'),
    entry(5, 'COMPLETED', 24, 8, 190, 150),
    entry(6, 'PLANNING'),
    entry(7, 'CURRENT', 5, 0, 12),
    entry(8, 'CURRENT', 6, 0, 40),
    entry(9, 'PLANNING'),
    entry(10, 'PLANNING'),
    entry(11, 'PLANNING'),
    entry(12, 'PAUSED', 9, 0, 260),
    entry(13, 'DROPPED', 3, 4, 420),
    entry(14, 'COMPLETED', 12, 8, 80, 60),
    entry(15, 'COMPLETED', 25, 7, 330, 290),
    entry(16, 'REPEATING', 4, 10, 20, 900),
    entry(17, 'PLANNING'),
    entry(18, 'COMPLETED', 12, 6, 1500, 1480),
    entry(19, 'COMPLETED', 1, 9, 25, 25),
    entry(20, 'PLANNING'),
  ];
}
