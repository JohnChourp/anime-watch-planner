import { Injectable, inject, signal } from '@angular/core';

import { UnauthorizedError } from '../auth/anilist-viewer';
import { AuthService } from '../auth/auth.service';
import { RateLimitedError, searchAnime, type Media } from '../list/anilist-list';

/** AniList matches whole words, so "fri" finds nothing while "frieren" does (measured 2026-11-30). */
export const MIN_SEARCH_LENGTH = 3;

export type SearchState = 'idle' | 'loading' | 'done' | 'error';

/**
 * The AniList search of the Add page (task 4.1). The page waits until typing pauses (debounce) before it calls
 * `search`; here every distinct text costs at most one call while the app runs, and only the newest answer shows.
 */
@Injectable({ providedIn: 'root' })
export class SearchService {
  private readonly auth = inject(AuthService);
  private fetchFn: typeof fetch = (...args) => fetch(...args);
  private readonly answers = new Map<string, Media[]>();
  private latest = '';

  readonly state = signal<SearchState>('idle');
  readonly results = signal<readonly Media[]>([]);
  readonly message = signal<string | null>(null);

  /** For tests. */
  useFetch(fn: typeof fetch): void {
    this.fetchFn = fn;
  }

  async search(text: string): Promise<void> {
    const words = text.trim().replace(/\s+/g, ' ');
    const key = words.toLowerCase();
    this.latest = key;
    this.message.set(null);
    if (words.length < MIN_SEARCH_LENGTH) {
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
    const token = this.auth.accessToken();
    if (!token) return;
    this.state.set('loading');
    try {
      const found = await searchAnime(token, words, this.fetchFn);
      this.answers.set(key, found);
      if (this.latest !== key) return;
      this.results.set(found);
      this.state.set('done');
    } catch (error) {
      if (this.latest !== key) return;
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
