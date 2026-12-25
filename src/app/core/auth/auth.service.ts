import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

import { anilistFetch } from '../anilist/anilist-fetch';
import { demoAniList } from '../demo/demo-anilist';
import { DEMO_TOKEN, DEMO_VIEWER } from '../demo/demo-session';

import { fetchViewer, UnauthorizedError, type Viewer } from './anilist-viewer';
import { ANILIST } from './anilist.config';
import { AuthPlatform } from './auth-platform';
import { authorizeUrl, parseAuthRedirect, type StoredToken } from './auth-redirect';

export type AuthStatus = 'loading' | 'signedOut' | 'signingIn' | 'signedIn';

/** A redirect is accepted only within this time after the user tapped "Sign in". */
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** Shown when "Sign in" is tapped without a network; cleared when the network comes back. */
export const OFFLINE_MESSAGE = 'You are offline. Check your connection and try again.';
/** Sign-out could not delete the saved sign-in; a marker makes the next start delete it (task 1amndjnrp4z). */
export const SIGN_OUT_RETRY_MESSAGE =
  'Sign-out did not fully finish on this device. The app will try again the next time it opens.';
/** The sign-in could not be deleted and the marker could not be written either: so the user can sign out again. */
export const SIGN_OUT_FAILED_MESSAGE =
  'Sign-out did not finish on this device. If you are signed in again next time, please sign out again.';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly platform = inject(AuthPlatform);
  private fetchFn: typeof fetch = anilistFetch;
  private readonly token = signal<StoredToken | null>(null);
  private deletingToken: Promise<void> | null = null;
  private started = false;
  /** The name request in flight, shared by callers with the same token (back online, resume and retries at once). */
  private viewerLoad: { token: StoredToken; done: Promise<void> } | null = null;

  readonly status = signal<AuthStatus>('loading');
  readonly viewer = signal<Viewer | null>(null);
  readonly sessionId = computed(() => this.token()?.sessionId);
  /** A short, plain message for the sign-in screen (expired session, failed sign-in, …). */
  readonly message = signal<string | null>(null);

  constructor() {
    if (typeof window !== 'undefined') {
      // The offline message is out of date once the network is back (G4 improvements, point 4).
      const online = () => {
        if (this.message() === OFFLINE_MESSAGE) this.message.set(null);
      };
      window.addEventListener('online', online);
      inject(DestroyRef).onDestroy(() => window.removeEventListener('online', online));
    }
  }

  /** For tests only. */
  useFetch(fn: typeof fetch): void {
    this.fetchFn = fn;
  }

  /** Call once at start-up: listens for the sign-in redirect and restores a saved session. */
  async start(now = Date.now()): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;
    try {
      await this.platform.onRedirect((url) => void this.handleRedirect(url));
      await this.platform.onSignInClosed(() => this.cancelSignIn());
    } catch {
      // Without the listeners sign-in cannot finish, but a saved session still works.
    }

    let saved: StoredToken | null = null;
    try {
      saved = await this.platform.readToken();
    } catch {
      // Unreadable secure storage (e.g. Android Keystore key reset after a screen-lock change).
      await this.signOut().catch(() => undefined);
      this.message.set('Please sign in again.');
    }
    const signedOut = saved ? await this.platform.signedOutSession() : null;
    if (saved && signedOut) {
      // A token without a session id is the legacy one: every newer sign-in saves an id. So the marker means it, even
      // when its derived id could not be computed the same way again.
      if (!saved.sessionId || saved.sessionId === signedOut) {
        // The user signed out of this sign-in, but its token could not be deleted then: never use it, delete it again.
        saved = null;
        await this.platform
          .deleteToken()
          .then(() => this.platform.clearSignOut())
          .catch(() => undefined); // Still failing: the marker stays and the next start tries again.
      } else {
        await this.platform.clearSignOut().catch(() => undefined); // From an older sign-in: no longer needed.
      }
    }
    if (saved && saved.expiresAt <= now) {
      await this.expire();
    } else if (saved) {
      if (!saved.sessionId) {
        // A stable, local-only cache identifier. Never replace a valid legacy Keychain item during migration.
        saved = { ...saved, sessionId: await legacySessionId(saved.accessToken) };
      }
      this.token.set(saved);
      this.status.set('signedIn');
      await this.loadViewer();
    } else if (this.status() === 'loading') {
      this.status.set('signedOut');
    }

    // The redirect may have cold-started the app (Android can kill it while the AniList page is open).
    const launchUrl = await this.platform.launchUrl().catch(() => null);
    if (launchUrl) {
      await this.handleRedirect(launchUrl, now);
    }
  }

  /** The AniList Bearer token for API calls, or null when signed out. An expired token signs the user out. */
  accessToken(now = Date.now()): string | null {
    const token = this.token();
    if (token && token.expiresAt <= now) {
      void this.expire();
      return null;
    }
    return token?.accessToken ?? null;
  }

  async signIn(now = Date.now()): Promise<void> {
    if (!ANILIST.clientId) {
      this.message.set('Sign-in is not set up yet: the AniList client id is missing.');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      // Without a network the AniList page shows the browser's own error page (G4 improvements, point 4).
      this.message.set(OFFLINE_MESSAGE);
      return;
    }
    this.message.set(null);
    this.status.set('signingIn');
    try {
      const state = crypto.randomUUID();
      await this.platform.writePending({ state, startedAt: now });
      await this.platform.openSignIn(authorizeUrl(state));
    } catch {
      this.status.set('signedOut');
      this.message.set('Could not open the AniList sign-in page.');
    }
  }

  /**
   * Opens the demo (6.4 Β): the app with a made-up list and no AniList account, so anyone can try it, Google's
   * reviewer too. Its sign-in is only in memory: the next start of the app is signed out again.
   */
  startDemo(): void {
    demoAniList.reset();
    void this.platform.deletePending().catch(() => undefined); // A sign-in left half way must not land in the demo.
    this.message.set(null);
    this.viewer.set(DEMO_VIEWER);
    this.token.set({ accessToken: DEMO_TOKEN, expiresAt: Infinity, sessionId: crypto.randomUUID() });
    this.status.set('signedIn');
  }

  /** Back to the sign-in screen without a message, e.g. when the user closes the AniList page. */
  cancelSignIn(): void {
    if (this.status() === 'signingIn') {
      this.status.set('signedOut');
    }
  }

  /**
   * Handles `com.john.animewatchplanner://auth…`. Accepted only for a sign-in the user started on this
   * device in the last 15 minutes, and only with the same `state` when AniList sends one back, so a link
   * from a web page or another app cannot sign the user in to someone else's account.
   */
  async handleRedirect(url: string, now = Date.now()): Promise<void> {
    const result = parseAuthRedirect(url, now);
    if (!result) {
      return;
    }
    const pending = await this.platform.readPending().catch(() => null);
    const expected = pending && now - pending.startedAt <= SIGN_IN_WINDOW_MS ? pending.state : null;
    if (!expected || (result.state !== null && result.state !== expected)) {
      return;
    }
    await this.platform.deletePending().catch(() => undefined);
    await this.platform.closeSignIn();

    if (result.kind === 'error') {
      this.status.set('signedOut');
      this.message.set(`Sign-in did not finish: ${result.reason}`);
      return;
    }
    const token = { ...result.token, sessionId: crypto.randomUUID() };
    try {
      if (this.deletingToken) await this.deletingToken.catch(() => undefined);
      await this.platform.writeToken(token);
    } catch {
      this.status.set('signedOut');
      this.message.set('Could not save the sign-in on this device. Please try again.');
      return;
    }
    this.viewer.set(null);
    this.token.set(token);
    this.message.set(null);
    this.status.set('signedIn');
    await this.loadViewer();
  }

  /** Signs out on this device: forgets the token. ListService sees the status change and deletes the saved list. */
  async signOut(): Promise<void> {
    if (this.deletingToken) return this.deletingToken;
    const { sessionId, accessToken } = this.token() ?? {};
    this.token.set(null);
    this.viewer.set(null);
    this.message.set(null);
    if (accessToken === DEMO_TOKEN) {
      this.status.set('signedOut'); // The demo saved no sign-in, so there is none to delete.
      return;
    }
    this.status.set('loading');
    this.deletingToken = this.platform
      .deleteToken()
      .catch(() => this.signOutNotFinished(sessionId))
      .finally(() => {
        this.deletingToken = null;
        if (!this.token()) this.status.set('signedOut');
      });
    return this.deletingToken;
  }

  /**
   * Deleting the token failed (Keychain or Keystore error). The user still ends signed out, and a marker file with the
   * session id makes the next start delete that token instead of signing in again. Never rejects.
   */
  private async signOutNotFinished(sessionId: string | undefined): Promise<void> {
    if (!sessionId) return; // Nothing was signed in on this device.
    const marked = await this.platform.markSignOut(sessionId).then(
      () => true,
      () => false,
    );
    this.message.set(marked ? SIGN_OUT_RETRY_MESSAGE : SIGN_OUT_FAILED_MESSAGE);
  }

  /** Any AniList call that gets a 401 calls this: the user signs in again, with a clear message. */
  async expire(): Promise<void> {
    await this.signOut().catch(() => undefined);
    // A message from the sign-out itself (the token could not be deleted) matters more, so it is kept.
    if (this.status() === 'signedOut' && !this.message()) {
      this.message.set('Your AniList session has ended. Please sign in again.');
    }
  }

  /** Asks AniList who is signed in; the list refresh calls it again when the first try was offline. */
  loadViewer(): Promise<void> {
    const token = this.token();
    if (!token) {
      return Promise.resolve();
    }
    if (this.viewerLoad?.token === token) return this.viewerLoad.done;
    const load = { token, done: this.fetchViewerFor(token) };
    this.viewerLoad = load;
    void load.done.finally(() => {
      if (this.viewerLoad === load) this.viewerLoad = null;
    });
    return load.done;
  }

  private async fetchViewerFor(token: StoredToken): Promise<void> {
    try {
      const viewer = await fetchViewer(token.accessToken, this.fetchFn);
      if (this.token() === token) this.viewer.set(viewer);
    } catch (error) {
      if (this.token() === token && error instanceof UnauthorizedError) {
        await this.expire();
      }
      // Offline or AniList down: stay signed in; the name shows up next time.
    }
  }
}

async function legacySessionId(accessToken: string): Promise<string> {
  let bytes: Uint8Array;
  try {
    const input = new TextEncoder().encode('anime-watch-planner/offline-list/' + accessToken);
    bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  } catch {
    // Keep the valid sign-in even when a WebView cannot derive a stable offline identifier.
    bytes = crypto.getRandomValues(new Uint8Array(32));
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
