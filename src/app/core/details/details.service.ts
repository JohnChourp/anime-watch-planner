import { Injectable, inject, signal } from '@angular/core';

import { anilistFetch } from '../anilist/anilist-fetch';
import { UnauthorizedError } from '../auth/anilist-viewer';
import { AuthService } from '../auth/auth.service';
import { fetchDetails, RateLimitedError, type MediaDetails } from '../list/anilist-list';

/** What is known of the details of one anime: on their way, here, or not reached. */
export type DetailsState =
  | { state: 'loading'; message: string }
  | { state: 'done'; details: MediaDetails }
  | { state: 'error'; message: string };

/**
 * What the list on the phone does not have about an anime (B1.2): its summary, its main studios and its end date. Asked
 * for when the page of that anime opens, and kept in memory: one call for each anime while the app runs. A call that
 * failed is sent again only when the user asks, and one still waiting for AniList is not sent once its page is closed or
 * the session has ended.
 */
@Injectable({ providedIn: 'root' })
export class DetailsService {
  private readonly auth = inject(AuthService);
  private fetchFn: typeof fetch = anilistFetch;
  /** The sign-in the answers belong to: another one, or the demo (6.4 Β), starts with none. */
  private askedWith: string | null = null;
  /** The pages that are open. One can still be leaving when the next of the same anime comes. */
  private readonly pages = new Set<{ mediaId: number }>();

  /** By AniList's id of the anime. */
  readonly known = signal<ReadonlyMap<number, DetailsState>>(new Map());

  /** For tests. */
  useFetch(fn: typeof fetch): void {
    this.fetchFn = fn;
  }

  /** A page of this anime opens. Gives back what the page calls when it closes. */
  watch(mediaId: number): () => void {
    const page = { mediaId };
    this.pages.add(page);
    return () => void this.pages.delete(page);
  }

  async load(mediaId: number): Promise<void> {
    const token = this.auth.accessToken();
    if (token !== this.askedWith) {
      this.askedWith = token;
      this.known.set(new Map());
    }
    const before = this.known().get(mediaId);
    if (!token || (before && before.state !== 'error')) return;
    const set = (state: DetailsState) => {
      if (this.askedWith === token) this.known.update((known) => new Map(known).set(mediaId, state));
    };
    set({ state: 'loading', message: 'Loading the summary…' });
    let dropped = false;
    const send: typeof fetch = (url, init) => {
      dropped = this.auth.accessToken() !== token || ![...this.pages].some((page) => page.mediaId === mediaId);
      return dropped ? Promise.reject(new Error('Not needed any more.')) : this.fetchFn(url, init);
    };
    try {
      const details = await fetchDetails(token, mediaId, send, {
        onWait: (seconds) => set({ state: 'loading', message: `AniList is busy. Waiting ${seconds} s…` }),
      });
      set({ state: 'done', details });
    } catch (error) {
      if (dropped) {
        // The next time its page opens, it is asked for as if for the first time.
        if (this.askedWith === token) this.known.update((all) => new Map([...all].filter(([id]) => id !== mediaId)));
        return;
      }
      set({
        state: 'error',
        message:
          error instanceof RateLimitedError
            ? 'AniList is busy. Try again in a minute.'
            : 'The summary could not be loaded. Check your connection and try again.',
      });
      if (error instanceof UnauthorizedError && this.askedWith === token) await this.auth.expire();
    }
  }
}
