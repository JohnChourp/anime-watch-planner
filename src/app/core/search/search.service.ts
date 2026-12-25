import { Injectable, inject, signal } from '@angular/core';

import { anilistFetch } from '../anilist/anilist-fetch';
import { UnauthorizedError } from '../auth/anilist-viewer';
import { AuthService } from '../auth/auth.service';
import { RateLimitedError, searchAnime, type Media } from '../list/anilist-list';

/** AniList matches whole words, so "fri" finds nothing while "frieren" does (measured 2026-11-30). */
export const MIN_SEARCH_LENGTH = 3;

/** Japanese, Chinese and Korean titles are often 2 characters long (銀魂), and AniList matches native titles. */
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** Whether the text is long enough to send: 3 characters, or 2 in Japanese, Chinese or Korean. */
export function searchable(text: string): boolean {
  const words = text.trim();
  return words.length >= MIN_SEARCH_LENGTH || (words.length >= 2 && CJK.test(words));
}

export type SearchState = 'idle' | 'loading' | 'done' | 'error';

/**
 * The AniList search of the Add page (task 4.1). The page waits until typing pauses (debounce) before it calls
 * `search`; here every distinct text costs at most one call while the app runs, and only the newest answer shows.
 */
@Injectable({ providedIn: 'root' })
export class SearchService {
  private readonly auth = inject(AuthService);
  private fetchFn: typeof fetch = anilistFetch;
  private readonly answers = new Map<string, Media[]>();
  private latest = '';
  /** The sign-in the answers belong to: another one, or the demo (6.4 Β), starts with none. */
  private askedWith: string | null = null;

  readonly state = signal<SearchState>('idle');
  readonly results = signal<readonly Media[]>([]);
  readonly message = signal<string | null>(null);

  /** For tests. */
  useFetch(fn: typeof fetch): void {
    this.fetchFn = fn;
  }

  async search(text: string): Promise<void> {
    const words = text.trim().replace(/\s+/g, ' ');
    const token = this.auth.accessToken();
    if (token !== this.askedWith) {
      this.askedWith = token;
      this.answers.clear();
      this.results.set([]);
    }
    const key = words.toLowerCase();
    const current = () => this.latest === key && this.askedWith === token;
    this.latest = key;
    this.message.set(null);
    if (!searchable(words)) {
      this.results.set([]);
      this.state.set('idle');
      return;
    }
    const known = this.answers.get(key);
    if (known) {
      this.results.set(known);
      this.state.set('done');
      return;
    }
    if (!token) {
      this.results.set([]);
      this.state.set('idle');
      return;
    }
    this.state.set('loading');
    // While the shared gate waits, newer text makes this search pointless: it is dropped before it is sent.
    const send: typeof fetch = (url, init) =>
      current() ? this.fetchFn(url, init) : Promise.reject(new Error('Search replaced.'));
    try {
      const found = await searchAnime(token, words, send, {
        onWait: (seconds) => {
          if (current()) this.message.set(`AniList is busy. Waiting ${seconds} s…`);
        },
      });
      if (this.askedWith === token) this.answers.set(key, found);
      if (!current()) return;
      this.message.set(null);
      this.results.set(found);
      this.state.set('done');
    } catch (error) {
      if (!current()) return;
      this.results.set([]);
      this.state.set('error');
      if (error instanceof UnauthorizedError) {
        await this.auth.expire();
        return;
      }
      this.message.set(
        error instanceof RateLimitedError
          ? 'AniList is busy. Try again in a minute.'
          : 'Could not search AniList. Check your connection and try again.',
      );
    }
  }
}
