import type { ListEntry, ListStatus, Relation } from '../list/anilist-list';

/** Test data only: one list entry with the fields the suggestion rules read. */
export interface TestEntry {
  id: number;
  status?: ListStatus;
  progress?: number;
  score?: number;
  repeat?: number;
  /** AniList seconds. */
  updatedAt?: number;
  completed?: [number, number, number] | [number, number] | [number];
  started?: [number, number, number];
  episodes?: number | null;
  mediaStatus?: string;
  format?: string;
  year?: number;
  genres?: string[];
  tags?: { name: string; rank: number }[];
  averageScore?: number | null;
  duration?: number | null;
  relations?: Relation[];
}

const date = (parts?: number[]) =>
  parts ? { year: parts[0] ?? null, month: parts[1] ?? null, day: parts[2] ?? null } : null;

export function testEntry(spec: TestEntry): ListEntry {
  return {
    id: spec.id * 100,
    status: spec.status ?? 'PLANNING',
    progress: spec.progress ?? 0,
    score: spec.score ?? 0,
    repeat: spec.repeat ?? 0,
    startedAt: date(spec.started),
    completedAt: date(spec.completed),
    updatedAt: spec.updatedAt ?? 1,
    media: {
      id: spec.id,
      title: { romaji: `Anime ${spec.id}`, english: null },
      cover: null,
      format: spec.format ?? 'TV',
      episodes: spec.episodes === undefined ? 12 : spec.episodes,
      status: spec.mediaStatus ?? 'FINISHED',
      season: null,
      seasonYear: spec.year ?? 2020,
      nextEpisode: null,
      startDate: { year: spec.year ?? 2020, month: 1, day: 1 },
      relations: spec.relations ?? [],
      genres: spec.genres ?? [],
      tags: spec.tags ?? [],
      averageScore: spec.averageScore === undefined ? null : spec.averageScore,
      duration: spec.duration === undefined ? 24 : spec.duration,
    },
  };
}

/** A related anime, as AniList links it. */
export function rel(id: number, type: string, year = 2020, extra: Partial<Relation['media']> = {}): Relation {
  return {
    type,
    media: {
      id,
      title: { romaji: `Anime ${id}`, english: null },
      format: 'TV',
      status: 'FINISHED',
      episodes: 12,
      startDate: { year, month: 1, day: 1 },
      ...extra,
    },
  };
}
