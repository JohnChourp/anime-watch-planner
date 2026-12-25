import type { ListDate, ListStatus } from '../list/anilist-list';

import { demoEntries, demoMedia, listDate, type DemoEntry, type DemoMedia } from './demo-list';
import { DEMO_VIEWER } from './demo-session';
import { demoDetails } from './demo-summaries';

interface Variables {
  id?: number;
  mediaId?: number;
  status?: ListStatus;
  progress?: number;
  scoreRaw?: number;
  /** These three come only with Undo (B1.6). */
  repeat?: number;
  startedAt?: ListDate;
  completedAt?: ListDate;
  search?: string;
}

/**
 * Answers the app's AniList calls inside the app while the demo is open (6.4 Β), so every page works as with an
 * account and nothing leaves the phone. The changes live in memory: each demo starts from the same list.
 */
export class DemoAniList {
  private media = new Map<number, DemoMedia>();
  private entries: DemoEntry[] = [];

  reset(now = Date.now()): void {
    this.media = demoMedia(now);
    this.entries = demoEntries(now, this.media);
  }

  answer(body: BodyInit | null | undefined, now = Date.now()): Response {
    if (!this.media.size) this.reset(now);
    const { query, variables = {} } = JSON.parse(String(body)) as { query: string; variables?: Variables };
    const data = this.dataFor(query, variables, now);
    return new Response(JSON.stringify(data ? { data } : { errors: [{ message: 'Not in the demo.' }] }), {
      status: data ? 200 : 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  private dataFor(query: string, variables: Variables, now: number): object | null {
    if (query.includes('SaveMediaListEntry')) {
      const saved = this.save(variables, now);
      return saved && { SaveMediaListEntry: saved };
    }
    if (query.includes('MediaListCollection')) {
      return { MediaListCollection: { hasNextChunk: false, lists: [{ entries: this.entries }] } };
    }
    if (query.includes('mediaList(')) {
      const mediaList = [...this.entries].sort((a, b) => b.updatedAt - a.updatedAt);
      return { Page: { pageInfo: { hasNextPage: false }, mediaList } };
    }
    if (query.includes('media(search')) return { Page: { media: this.search(variables.search ?? '') } };
    if (query.includes('Media(id')) {
      const media = this.media.get(variables.id ?? NaN);
      return media ? { Media: demoDetails(media) } : null;
    }
    return query.includes('Viewer') ? { Viewer: DEMO_VIEWER } : null;
  }

  /** Every word must be in the title. */
  private search(text: string): DemoMedia[] {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return [...this.media.values()].filter(({ title }) =>
      words.every((word) => title.english.toLowerCase().includes(word)),
    );
  }

  /** As AniList: the last episode completes a title, and a finished title has all its episodes and a finish date. */
  private save({ id, mediaId, status, progress, scoreRaw, ...undo }: Variables, now: number): DemoEntry | null {
    const before = this.entries.find((entry) => entry.id === id || entry.media.id === mediaId);
    const media = before?.media ?? this.media.get(mediaId ?? NaN);
    if (!media) return null;
    const last = progress === media.episodes && before?.status !== 'REPEATING';
    const next = status ?? (last ? 'COMPLETED' : (before?.status ?? 'PLANNING'));
    const finished = next === 'COMPLETED' && before?.status !== 'COMPLETED';
    const after: DemoEntry = {
      id: before?.id ?? 1000 + media.id,
      status: next,
      progress: progress ?? (finished ? media.episodes : (before?.progress ?? 0)),
      score: scoreRaw === undefined ? (before?.score ?? 0) : scoreRaw / 10,
      repeat: undo.repeat ?? before?.repeat ?? 0,
      updatedAt: Math.round(now / 1000),
      startedAt: undo.startedAt ?? before?.startedAt ?? (next === 'PLANNING' ? null : listDate(now)),
      completedAt: undo.completedAt ?? (finished ? listDate(now) : (before?.completedAt ?? null)),
      media,
    };
    this.entries = [...this.entries.filter((entry) => entry !== before), after];
    return after;
  }
}

export const demoAniList = new DemoAniList();
