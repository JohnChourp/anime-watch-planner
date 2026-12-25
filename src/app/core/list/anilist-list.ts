import { anilistGate, type GateOptions } from '../anilist/anilist-gate';
import { UnauthorizedError } from '../auth/anilist-viewer';
import { ANILIST } from '../auth/anilist.config';

import { plainText } from './plain-text';

/** AniList list statuses; the app's six states map 1:1 to them. */
export const LIST_STATUSES = ['CURRENT', 'PLANNING', 'COMPLETED', 'DROPPED', 'PAUSED', 'REPEATING'] as const;
export type ListStatus = (typeof LIST_STATUSES)[number];

export interface ListDate {
  year: number | null;
  month: number | null;
  day: number | null;
}

/** One entry of the user's anime list, with only the fields the list screens need (decided 2026-11-25). */
export interface ListEntry {
  id: number;
  status: ListStatus;
  progress: number;
  /** 0–10; 0 means "no score given". */
  score: number;
  repeat: number;
  /** Older on-device lists have no dates until their entries are refreshed. */
  startedAt?: ListDate | null;
  completedAt?: ListDate | null;
  /** AniList server time, in seconds. */
  updatedAt: number;
  media: {
    id: number;
    /** Both kept, so the list screens can follow the user's AniList title language later. */
    title: { romaji: string | null; english: string | null };
    cover: string | null;
    format: string | null;
    episodes: number | null;
    status: string | null;
    season: string | null;
    seasonYear: number | null;
    nextEpisode: { episode: number; airingAt: number } | null;
    /** List entries only (task 4.3); search results have none. */
    startDate?: ListDate | null;
    /** Related anime, for franchise grouping and watch order (task 4.3, decision A1). List entries only. */
    relations?: Relation[];
    /** The fields of the suggestion rules (Phase 5, CACHE_VERSION 3). List entries only. */
    genres?: string[];
    /** Rank 1–100: how strongly the tag fits this anime. */
    tags?: { name: string; rank: number }[];
    /** AniList users' average, 0–100; null when AniList has none. */
    averageScore?: number | null;
    /** Minutes per episode. */
    duration?: number | null;
  };
}

/** What a change can alter in an entry, and Undo puts back (B1.6). */
export type EntryValues = Pick<ListEntry, 'status' | 'progress' | 'score' | 'repeat' | 'startedAt' | 'completedAt'>;

/** One related anime, as AniList links it (task 4.3). Manga and novels are left out. */
export interface Relation {
  /** AniList relation type, version 2: SEQUEL, PREQUEL, PARENT, SIDE_STORY, SUMMARY, … */
  type: string;
  media: {
    id: number;
    title: { romaji: string | null; english: string | null };
    format: string | null;
    status: string | null;
    episodes: number | null;
    startDate: ListDate | null;
  };
}

/** What only the anime's own page shows (B1.2). The list never asks for it: it would make every full refresh larger. */
export interface MediaDetails {
  /** The summary as plain text; empty when AniList has none. */
  summary: string;
  /** The main studios, most often one. */
  studios: string[];
  endDate: ListDate | null;
}

/** AniList answered 429: too many requests, after the gate's one retry when the caller asked for it. */
export class RateLimitedError extends Error {
  constructor() {
    super('AniList is getting too many requests.');
  }
}

/** AniList caps perChunk at 500, so a list of up to 500 entries is one call. */
const PER_CHUNK = 500;
/** A guard against a server that never says "no next chunk": 20 × 500 = 10,000 entries. */
const MAX_CHUNKS = 20;
/** A pause between chunks, so a big list does not trip AniList's burst limiter. */
const CHUNK_PAUSE_MS = 1500;

/**
 * The anime fields the list and the search ask for (decided 2026-11-25: list fields only). `isAdult`: AniList sends
 * adult titles inside a user's list (measured 2026-12-17), and the app shows them nowhere (6.4 Γ).
 */
const MEDIA_FIELDS = `
    id isAdult format episodes status season seasonYear
    title { romaji english }
    coverImage { large }
    nextAiringEpisode { episode airingAt }`;

/**
 * The related anime of a list entry (task 4.3, decision A1): one call still brings the whole list.
 * Measured 2026-12-01 on a 438-entry list: 1 call, 739 KB, 1.5 s.
 */
const RELATION_FIELDS = `
    startDate { year month day }
    relations {
      edges {
        relationType(version: 2)
        node { id type isAdult format status episodes title { romaji english } startDate { year month day } }
      }
    }`;

/** What the suggestion rules read (Phase 5): taste from genres and tags, AniList's average, length. No descriptions. */
const RULE_FIELDS = `
    genres
    tags { name rank }
    averageScore
    duration`;

/** The entry fields both queries ask for (list fields 2026-11-25, relations task 4.3, rule fields Phase 5). */
const ENTRY_FIELDS = `
  id status progress repeat updatedAt
  startedAt { year month day }
  completedAt { year month day }
  score(format: POINT_10_DECIMAL)
  media { ${MEDIA_FIELDS} ${RELATION_FIELDS} ${RULE_FIELDS} }`;

const QUERY = `query ($userId: Int, $chunk: Int, $perChunk: Int) {
  MediaListCollection(userId: $userId, type: ANIME, chunk: $chunk, perChunk: $perChunk, forceSingleCompletedList: true) {
    hasNextChunk
    lists { entries { ${ENTRY_FIELDS} } }
  }
}`;

/** AniList caps perPage at 50. */
const CHANGES_PER_PAGE = 50;
/** More changes than 10 pages (500 entries) since the last check: a full refresh is cheaper. */
const MAX_CHANGE_PAGES = 10;

const CHANGES_QUERY = `query ($userId: Int, $page: Int, $perPage: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    mediaList(userId: $userId, type: ANIME, sort: UPDATED_TIME_DESC) { ${ENTRY_FIELDS} }
  }
}`;

/** One anime as the list screens and the search show it. */
export type Media = ListEntry['media'];

/** One page of 20 results, no "more" (decided 2026-11-30, task 4.1). */
export const SEARCH_PER_PAGE = 20;

/** Best match first; titles for adults never appear (decided 2026-11-30, task 4.1). */
const SEARCH_QUERY = `query ($search: String, $perPage: Int) {
  Page(page: 1, perPage: $perPage) {
    media(search: $search, type: ANIME, isAdult: false, sort: SEARCH_MATCH) { ${MEDIA_FIELDS} }
  }
}`;

/** One anime, asked for when its page opens (B1.2): 804 bytes for Frieren, measured 2026-12-10. */
const DETAILS_QUERY = `query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    description(asHtml: false)
    endDate { year month day }
    studios(isMain: true) { nodes { name } }
  }
}`;

type RawMedia = NonNullable<RawEntry['media']>;

interface RawEntry {
  id: number;
  status: ListStatus;
  progress: number | null;
  repeat: number | null;
  startedAt: ListDate | null;
  completedAt: ListDate | null;
  updatedAt: number | null;
  score: number | null;
  media: {
    id: number;
    isAdult?: boolean | null;
    format: string | null;
    episodes: number | null;
    status: string | null;
    season: string | null;
    seasonYear: number | null;
    title: { romaji: string | null; english: string | null } | null;
    coverImage: { large: string | null } | null;
    nextAiringEpisode: { episode: number; airingAt: number } | null;
    startDate?: ListDate | null;
    relations?: { edges: (RawRelation | null)[] | null } | null;
    genres?: (string | null)[] | null;
    tags?: ({ name: string | null; rank: number | null } | null)[] | null;
    averageScore?: number | null;
    duration?: number | null;
  } | null;
}

interface RawRelation {
  relationType: string | null;
  node: {
    id: number;
    type: string | null;
    isAdult?: boolean | null;
    format: string | null;
    status: string | null;
    episodes: number | null;
    title: { romaji: string | null; english: string | null } | null;
    startDate: ListDate | null;
  } | null;
}

interface DetailsData {
  Media?: {
    id: number;
    description: string | null;
    endDate: ListDate | null;
    studios: { nodes: ({ name: string | null } | null)[] | null } | null;
  } | null;
}

interface CollectionData {
  MediaListCollection?: { hasNextChunk: boolean | null; lists: { entries: RawEntry[] | null }[] | null } | null;
}

interface ChangesData {
  Page?: { pageInfo: { hasNextPage: boolean | null } | null; mediaList: RawEntry[] | null } | null;
}

/** Address an existing list entry by its entry id. AniList supplies the confirmed fields, including dates. */
export async function saveStatus(
  accessToken: string,
  id: number,
  status: ListStatus,
  fetchFn: typeof fetch,
  options: GateOptions,
): Promise<ListEntry> {
  const mutation = `mutation ($id: Int!, $status: MediaListStatus!) {
    SaveMediaListEntry(id: $id, status: $status) { ${ENTRY_FIELDS} }
  }`;
  const data = await post<{ SaveMediaListEntry?: RawEntry | null }>(
    accessToken,
    mutation,
    { id, status },
    fetchFn,
    options,
  );
  const raw = data.SaveMediaListEntry;
  const entry = raw && toEntry(raw);
  if (!entry || entry.id !== id || entry.status !== status) {
    throw new Error('AniList did not confirm the status change.');
  }
  return entry;
}

/**
 * Sets the watched episodes of an existing list entry (task 4.2). AniList answers with the whole confirmed entry.
 * With `status`, the same write also sends the status (task 4.5): on the last episode AniList may mark the title
 * Completed by itself, so the caller reads the status AniList returns.
 */
export async function saveProgress(
  accessToken: string,
  id: number,
  progress: number,
  fetchFn: typeof fetch,
  options: GateOptions,
  status?: ListStatus,
): Promise<ListEntry> {
  const mutation = status
    ? `mutation ($id: Int!, $progress: Int!, $status: MediaListStatus!) {
    SaveMediaListEntry(id: $id, progress: $progress, status: $status) { ${ENTRY_FIELDS} }
  }`
    : `mutation ($id: Int!, $progress: Int!) {
    SaveMediaListEntry(id: $id, progress: $progress) { ${ENTRY_FIELDS} }
  }`;
  const data = await post<{ SaveMediaListEntry?: RawEntry | null }>(
    accessToken,
    mutation,
    status ? { id, progress, status } : { id, progress },
    fetchFn,
    options,
  );
  const raw = data.SaveMediaListEntry;
  const entry = raw && toEntry(raw);
  if (!entry || entry.id !== id || entry.progress !== progress) {
    throw new Error('AniList did not confirm the episode count.');
  }
  return entry;
}

/**
 * Sets the score of an existing list entry (B1.1): 0–10, where 0 takes the score away. It goes as `scoreRaw`, AniList's
 * own 0–100 value, so it means the same whatever scale the account shows (stars, smileys, 10 or 100 points).
 */
export async function saveScore(
  accessToken: string,
  id: number,
  score: number,
  fetchFn: typeof fetch,
  options: GateOptions,
): Promise<ListEntry> {
  const mutation = `mutation ($id: Int!, $scoreRaw: Int!) {
    SaveMediaListEntry(id: $id, scoreRaw: $scoreRaw) { ${ENTRY_FIELDS} }
  }`;
  const data = await post<{ SaveMediaListEntry?: RawEntry | null }>(
    accessToken,
    mutation,
    { id, scoreRaw: Math.round(score * 10) },
    fetchFn,
    options,
  );
  const raw = data.SaveMediaListEntry;
  const entry = raw && toEntry(raw);
  if (!entry || entry.id !== id || entry.score !== score) {
    throw new Error('AniList did not confirm the score.');
  }
  return entry;
}

const VALUE_TYPES = {
  status: 'MediaListStatus',
  progress: 'Int',
  scoreRaw: 'Int',
  repeat: 'Int',
  startedAt: 'FuzzyDateInput',
  completedAt: 'FuzzyDateInput',
} as const;
const NO_DATE: ListDate = { year: null, month: null, day: null };

/**
 * Writes several values of an existing entry at once (B1.6): Undo puts back all that a change altered. A null date is
 * sent as an empty one. As with `saveProgress`, the caller reads the status AniList returns.
 */
export async function saveValues(
  accessToken: string,
  id: number,
  { score, startedAt, completedAt, ...rest }: Partial<EntryValues>,
  fetchFn: typeof fetch,
  options: GateOptions,
): Promise<ListEntry> {
  const values: Partial<Record<keyof typeof VALUE_TYPES, unknown>> = {
    ...rest,
    ...(score === undefined ? {} : { scoreRaw: Math.round(score * 10) }),
    ...(startedAt === undefined ? {} : { startedAt: startedAt ?? NO_DATE }),
    ...(completedAt === undefined ? {} : { completedAt: completedAt ?? NO_DATE }),
  };
  const names = Object.keys(values) as (keyof typeof VALUE_TYPES)[];
  const mutation = `mutation ($id: Int!, ${names.map((name) => `$${name}: ${VALUE_TYPES[name]}`).join(', ')}) {
    SaveMediaListEntry(id: $id, ${names.map((name) => `${name}: $${name}`).join(', ')}) { ${ENTRY_FIELDS} }
  }`;
  const data = await post<{ SaveMediaListEntry?: RawEntry | null }>(
    accessToken,
    mutation,
    { id, ...values },
    fetchFn,
    options,
  );
  const raw = data.SaveMediaListEntry;
  const entry = raw && toEntry(raw);
  if (
    !entry ||
    entry.id !== id ||
    (rest.progress !== undefined && entry.progress !== rest.progress) ||
    (score !== undefined && entry.score !== score)
  ) {
    throw new Error('AniList did not confirm the old values.');
  }
  return entry;
}

/** Adds an anime to the user's list with a status. AniList creates the entry and returns it with its new id. */
export async function addEntry(
  accessToken: string,
  mediaId: number,
  status: ListStatus,
  fetchFn: typeof fetch,
  options: GateOptions = {},
): Promise<ListEntry> {
  const mutation = `mutation ($mediaId: Int!, $status: MediaListStatus!) {
    SaveMediaListEntry(mediaId: $mediaId, status: $status) { ${ENTRY_FIELDS} }
  }`;
  const data = await post<{ SaveMediaListEntry?: RawEntry | null }>(
    accessToken,
    mutation,
    { mediaId, status },
    fetchFn,
    options,
  );
  const raw = data.SaveMediaListEntry;
  const entry = raw && toEntry(raw);
  if (!entry || entry.media.id !== mediaId || entry.status !== status) {
    throw new Error('AniList did not confirm the new entry.');
  }
  return entry;
}

/** Up to 20 anime that match the words, best match first, never titles for adults. One call. Throws like fetchList. */
export async function searchAnime(
  accessToken: string,
  search: string,
  fetchFn: typeof fetch = fetch,
  options: GateOptions = {},
): Promise<Media[]> {
  const data = await post<{ Page?: { media: (RawMedia | null)[] | null } | null }>(
    accessToken,
    SEARCH_QUERY,
    { search, perPage: SEARCH_PER_PAGE },
    fetchFn,
    options,
  );
  const media = data.Page?.media;
  if (!Array.isArray(media)) {
    throw new Error('AniList returned an incomplete search.');
  }
  return media.filter((item): item is RawMedia => !!item).map(toMedia);
}

/** The summary, the main studios and the end date of one anime (B1.2). One call. Throws like fetchList. */
export async function fetchDetails(
  accessToken: string,
  mediaId: number,
  fetchFn: typeof fetch = fetch,
  options: GateOptions = {},
): Promise<MediaDetails> {
  const media = (await post<DetailsData>(accessToken, DETAILS_QUERY, { id: mediaId }, fetchFn, options)).Media;
  if (media?.id !== mediaId) {
    throw new Error('AniList returned a different anime.');
  }
  return {
    summary: plainText(media.description ?? ''),
    studios: (media.studios?.nodes ?? []).map((studio) => studio?.name).filter((name): name is string => !!name),
    endDate: media.endDate,
  };
}

/**
 * The user's whole anime list, private entries included: one call per 500 entries, sent one after another.
 * Throws UnauthorizedError on 401 or an invalid token, RateLimitedError on 429, Error otherwise.
 */
export async function fetchList(
  accessToken: string,
  userId: number,
  fetchFn: typeof fetch = fetch,
  pauseMs = CHUNK_PAUSE_MS,
  options: GateOptions = {},
): Promise<ListEntry[]> {
  const byId = new Map<number, ListEntry>();
  for (let chunk = 1; chunk <= MAX_CHUNKS; chunk++) {
    if (chunk > 1) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    const variables = { userId, chunk, perChunk: PER_CHUNK };
    const collection = (await post<CollectionData>(accessToken, QUERY, variables, fetchFn, options))
      .MediaListCollection;
    if (!Array.isArray(collection?.lists) || typeof collection.hasNextChunk !== 'boolean') {
      throw new Error('AniList returned an incomplete list.');
    }
    // Custom lists repeat entries, so keep each entry id once.
    for (const list of collection.lists) {
      if (!Array.isArray(list?.entries)) throw new Error('AniList returned an incomplete list group.');
      for (const raw of list.entries) {
        const entry = toEntry(raw);
        if (entry) {
          byId.set(entry.id, entry);
        }
      }
    }
    if (!collection.hasNextChunk) {
      return [...byId.values()];
    }
  }
  throw new Error('AniList kept sending more of the list than expected.');
}

/**
 * Only the entries changed since `since` (AniList seconds), newest first: pages of 50 until the first entry older
 * than `since`. Entries changed in the same second as `since` come back again, as AniList counts whole seconds.
 * Returns null when there are more than 10 pages of changes, so the caller fetches the whole list instead.
 * Cannot see deleted entries or media changes (a new episode date): the full refresh brings those.
 * Throws like fetchList.
 */
export async function fetchChanges(
  accessToken: string,
  userId: number,
  since: number,
  fetchFn: typeof fetch = fetch,
  pauseMs = CHUNK_PAUSE_MS,
): Promise<ListEntry[] | null> {
  const changed: ListEntry[] = [];
  for (let page = 1; page <= MAX_CHANGE_PAGES; page++) {
    if (page > 1) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    const variables = { userId, page, perPage: CHANGES_PER_PAGE };
    const result = (await post<ChangesData>(accessToken, CHANGES_QUERY, variables, fetchFn)).Page;
    if (!Array.isArray(result?.mediaList) || typeof result.pageInfo?.hasNextPage !== 'boolean') {
      throw new Error('AniList returned an incomplete page of changes.');
    }
    for (const raw of result.mediaList) {
      if ((raw.updatedAt ?? 0) < since) {
        return changed;
      }
      const entry = toEntry(raw);
      if (entry) {
        changed.push(entry);
      }
    }
    if (!result.pageInfo?.hasNextPage) {
      return changed;
    }
  }
  return null;
}

/** One GraphQL call, through the shared gate. Throws UnauthorizedError on 401 or an invalid token, RateLimitedError on 429, Error otherwise. */
async function post<T>(
  accessToken: string,
  query: string,
  variables: Record<string, unknown>,
  fetchFn: typeof fetch,
  options: GateOptions = {},
): Promise<T> {
  const init: RequestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ query, variables }),
  };
  const response = await anilistGate.send(fetchFn, ANILIST.graphqlUrl, init, options);
  if (response.status === 401) {
    throw new UnauthorizedError();
  }
  if (response.status === 429) {
    throw new RateLimitedError();
  }
  const body = (await response.json().catch(() => ({}))) as {
    data?: T;
    errors?: { status?: number; message?: string }[];
  };
  if (body.errors?.some((e) => e.status === 401 || /invalid token/i.test(e.message ?? ''))) {
    throw new UnauthorizedError();
  }
  if (body.errors?.some((e) => e.status === 429)) {
    throw new RateLimitedError();
  }
  if (!response.ok || !body.data || body.errors?.length) {
    throw new Error(`AniList list request failed (${response.status}).`);
  }
  return body.data;
}

/** An entry of an adult title is dropped as if it were not in the list (6.4 Γ): no screen shows it. */
function toEntry(raw: RawEntry): ListEntry | null {
  const media = raw.media;
  if (!media || media.isAdult === true) {
    return null;
  }
  return {
    id: raw.id,
    status: raw.status,
    progress: raw.progress ?? 0,
    score: raw.score ?? 0,
    repeat: raw.repeat ?? 0,
    startedAt: raw.startedAt ?? null,
    completedAt: raw.completedAt ?? null,
    updatedAt: raw.updatedAt ?? 0,
    media: {
      ...toMedia(media),
      startDate: media.startDate ?? null,
      relations: toRelations(media.relations?.edges),
      genres: (media.genres ?? []).filter((genre): genre is string => typeof genre === 'string' && genre !== ''),
      tags: toTags(media.tags),
      averageScore: finiteOrNull(media.averageScore),
      duration: finiteOrNull(media.duration),
    },
  };
}

/** Only tags with a name and a rank count for taste. */
function toTags(tags: RawMedia['tags']): { name: string; rank: number }[] {
  const result: { name: string; rank: number }[] = [];
  for (const tag of tags ?? []) {
    if (tag?.name && Number.isFinite(tag.rank)) result.push({ name: tag.name, rank: tag.rank as number });
  }
  return result;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Only anime: the app plans what to watch, so manga and novels never join a franchise group. Adult titles neither (6.4 Γ). */
function toRelations(edges: (RawRelation | null)[] | null | undefined): Relation[] {
  const relations: Relation[] = [];
  for (const edge of edges ?? []) {
    const node = edge?.node;
    if (!node || node.type !== 'ANIME' || node.isAdult === true || !edge.relationType) continue;
    relations.push({
      type: edge.relationType,
      media: {
        id: node.id,
        title: { romaji: node.title?.romaji ?? null, english: node.title?.english ?? null },
        format: node.format,
        status: node.status,
        episodes: node.episodes,
        startDate: node.startDate ?? null,
      },
    });
  }
  return relations;
}

function toMedia(media: RawMedia): Media {
  return {
    id: media.id,
    title: { romaji: media.title?.romaji ?? null, english: media.title?.english ?? null },
    cover: media.coverImage?.large ?? null,
    format: media.format,
    episodes: media.episodes,
    status: media.status,
    season: media.season,
    seasonYear: media.seasonYear,
    nextEpisode: media.nextAiringEpisode,
  };
}
