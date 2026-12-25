import { TestBed } from '@angular/core/testing';

import { DEMO_TOKEN, DEMO_VIEWER } from '../demo/demo-session';

import { AuthPlatform } from './auth-platform';
import type { PendingSignIn, StoredToken } from './auth-redirect';
import { AuthService, OFFLINE_MESSAGE, SIGN_OUT_FAILED_MESSAGE, SIGN_OUT_RETRY_MESSAGE } from './auth.service';

class FakePlatform {
  saved: StoredToken | null = null;
  pending: PendingSignIn | null = null;
  launch: string | null = null;
  failRead = false;
  failDelete = false;
  failMark = false;
  markedSession: string | null = null;
  opened: string[] = [];
  closed = 0;
  redirect?: (url: string) => void;
  async openSignIn(url: string) {
    this.opened.push(url);
  }
  async closeSignIn() {
    this.closed++;
  }
  async onRedirect(handler: (url: string) => void) {
    this.redirect = handler;
  }
  async onSignInClosed() {}
  async launchUrl() {
    return this.launch;
  }
  async readToken() {
    if (this.failRead) {
      throw new Error('keystore');
    }
    return this.saved;
  }
  async readPending() {
    return this.pending;
  }
  async writePending(pending: PendingSignIn) {
    this.pending = pending;
  }
  async deletePending() {
    this.pending = null;
  }
  async writeToken(token: StoredToken) {
    this.saved = token;
  }
  async deleteToken() {
    if (this.failDelete) {
      throw new Error('keychain');
    }
    this.saved = null;
  }
  async markSignOut(sessionId: string) {
    if (this.failMark) {
      throw new Error('disk full');
    }
    this.markedSession = sessionId;
  }
  async signedOutSession() {
    return this.markedSession;
  }
  async clearSignOut() {
    this.markedSession = null;
  }
}

const viewerResponse = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('AuthService', () => {
  let platform: FakePlatform;
  let auth: AuthService;
  const now = 1_000_000;

  beforeEach(() => {
    platform = new FakePlatform();
    TestBed.configureTestingModule({ providers: [{ provide: AuthPlatform, useValue: platform }] });
    auth = TestBed.inject(AuthService);
    auth.useFetch(viewerResponse(200, { data: { Viewer: { id: 7, name: 'Tester' } } }));
  });

  it('starts signed out without a saved token', async () => {
    await auth.start(now);
    expect(auth.status()).toBe('signedOut');
    expect(auth.message()).toBeNull();
  });

  it('opens the demo with no account, and leaving it touches no saved sign-in (6.4 Β)', async () => {
    // A sign-out that could not delete its token left this marker: the demo must not write its own over it.
    platform.saved = { accessToken: 'left-over', expiresAt: now + 1000, sessionId: 's' };
    platform.markedSession = 's';
    platform.failDelete = true;
    await auth.start(now);
    platform.pending = { state: 'half-way', startedAt: now };
    auth.startDemo();
    expect(platform.pending).toBeNull(); // A sign-in left half way cannot land in the demo.
    expect(auth.status()).toBe('signedIn');
    expect(auth.viewer()).toEqual(DEMO_VIEWER);
    expect(auth.accessToken()).toBe(DEMO_TOKEN);
    await auth.signOut();
    expect(auth.status()).toBe('signedOut');
    expect(auth.viewer()).toBeNull();
    expect(auth.message()).toBeNull();
    expect(platform.saved?.accessToken).toBe('left-over');
    expect(platform.markedSession).toBe('s');
  });

  it('restores a saved, valid token and loads the viewer', async () => {
    platform.saved = { accessToken: 't', expiresAt: now + 1000 };
    await auth.start(now);
    expect(auth.status()).toBe('signedIn');
    expect(auth.viewer()).toEqual({ id: 7, name: 'Tester' });
    expect(auth.accessToken(now)).toBe('t');
    expect(auth.sessionId()).toEqual(expect.any(String));
    expect(platform.saved).toEqual({ accessToken: 't', expiresAt: now + 1000 });
  });

  it('keeps legacy credentials intact and derives the same offline identity on the next launch', async () => {
    platform.saved = { accessToken: 'legacy-session', expiresAt: now + 60_000 };
    const write = vi.spyOn(platform, 'writeToken').mockRejectedValue(new Error('Keychain is not writable'));
    const remove = vi.spyOn(platform, 'deleteToken');
    await auth.start(now);
    const firstId = auth.sessionId();
    expect(firstId).toBeTruthy();
    const reopen = () => TestBed.runInInjectionContext(() => new AuthService());
    const offline = reopen();
    offline.useFetch(async () => {
      throw new Error('offline');
    });
    await offline.start(now + 1);
    expect(offline.sessionId()).toBe(firstId);
    expect(offline.accessToken(now + 1)).toBe('legacy-session');
    platform.saved = { accessToken: 'different-session', expiresAt: now + 60_000 };
    const other = reopen();
    other.useFetch(viewerResponse(200, { data: { Viewer: { id: 8, name: 'Other' } } }));
    await other.start(now + 1);
    expect(other.sessionId()).not.toBe(firstId);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('withdraws access immediately and shares a delayed device sign-out', async () => {
    platform.saved = { accessToken: 't', sessionId: 'known-session', expiresAt: now + 1000 };
    await auth.start(now);
    let finish!: () => void;
    const deletion = vi.spyOn(platform, 'deleteToken').mockImplementation(
      () =>
        new Promise<void>((r) => {
          finish = r;
        }),
    );
    const first = auth.signOut();
    const second = auth.signOut();
    expect(auth.accessToken(now)).toBeNull();
    expect(auth.sessionId()).toBeUndefined();
    expect(auth.viewer()).toBeNull();
    expect(auth.status()).not.toBe('signedIn');
    expect(deletion).toHaveBeenCalledTimes(1);
    finish();
    await Promise.all([first, second]);
    expect(auth.status()).toBe('signedOut');
  });

  it('restores the same local session identity offline without rewriting the token', async () => {
    platform.saved = { accessToken: 't', expiresAt: now + 1000, sessionId: 'known-session' };
    const write = vi.spyOn(platform, 'writeToken');
    auth.useFetch(async () => {
      throw new Error('offline');
    });
    await auth.start(now);
    expect(auth.sessionId()).toBe('known-session');
    expect(auth.viewer()).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it('ignores a delayed viewer result after the session has ended', async () => {
    platform.saved = { accessToken: 't', expiresAt: now + 1000, sessionId: 'known-session' };
    let finish!: (response: Response) => void;
    auth.useFetch(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const start = auth.start(now);
    await vi.waitFor(() => expect(finish).toBeDefined());
    await auth.signOut();
    finish(Response.json({ data: { Viewer: { id: 7, name: 'Demo' } } }));
    await start;
    expect(auth.sessionId()).toBeUndefined();
    expect(auth.viewer()).toBeNull();
  });

  it('signs out with a message when the saved token has expired', async () => {
    platform.saved = { accessToken: 't', expiresAt: now };
    await auth.start(now);
    expect(auth.status()).toBe('signedOut');
    expect(platform.saved).toBeNull();
    expect(auth.message()).toContain('sign in again');
  });

  it('signs out with a message when AniList answers 401', async () => {
    platform.saved = { accessToken: 't', expiresAt: now + 1000 };
    auth.useFetch(viewerResponse(401, { errors: [{ status: 401, message: 'Invalid token' }] }));
    await auth.start(now);
    expect(auth.status()).toBe('signedOut');
    expect(platform.saved).toBeNull();
  });

  it('stays signed in when AniList cannot be reached', async () => {
    platform.saved = { accessToken: 't', expiresAt: now + 1000 };
    auth.useFetch((async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch);
    await auth.start(now);
    expect(auth.status()).toBe('signedIn');
    expect(auth.viewer()).toBeNull();
  });

  const startSignIn = async () => {
    await auth.start(now);
    await auth.signIn(now);
    expect(platform.opened[0]).toContain(`state=${platform.pending?.state}`);
    return platform.pending?.state as string;
  };

  it('does not open the AniList page without a network, and says so (G4)', async () => {
    platform.saved = null;
    await auth.start(now);
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await auth.signIn(now);
    onLine.mockRestore();
    expect(platform.opened).toEqual([]);
    expect(platform.pending).toBeNull();
    expect(auth.status()).toBe('signedOut');
    expect(auth.message()).toBe('You are offline. Check your connection and try again.');
  });

  it('clears the offline message when the network comes back (G4)', async () => {
    await auth.start(now);
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await auth.signIn(now);
    onLine.mockRestore();
    expect(auth.message()).toBe(OFFLINE_MESSAGE);
    window.dispatchEvent(new Event('online'));
    expect(auth.message()).toBeNull();
  });

  it('keeps other messages when the network comes back', async () => {
    auth.message.set('Please sign in again.');
    window.dispatchEvent(new Event('online'));
    expect(auth.message()).toBe('Please sign in again.');
  });

  it('sends one name request for calls that overlap, and a new one after it ends (G4)', async () => {
    platform.saved = { accessToken: 't', expiresAt: now + 1000 };
    await auth.start(now);
    let release!: () => void;
    const fetchFn = vi.fn(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return new Response(JSON.stringify({ data: { Viewer: { id: 7, name: 'Tester' } } }), { status: 200 });
    });
    auth.useFetch(fetchFn as unknown as typeof fetch);
    const first = auth.loadViewer();
    const second = auth.loadViewer();
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledOnce());
    release();
    await Promise.all([first, second]);
    const third = auth.loadViewer();
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    release();
    await third;
  });

  it('saves the token from the redirect and closes the sign-in page', async () => {
    const state = await startSignIn();
    await auth.handleRedirect(`com.john.animewatchplanner://auth#access_token=new&expires_in=60&state=${state}`, now);
    expect(platform.pending).toBeNull();
    expect(platform.saved).toEqual({ accessToken: 'new', expiresAt: now + 60_000, sessionId: auth.sessionId() });
    expect(auth.sessionId()).toEqual(expect.any(String));
    expect(platform.closed).toBe(1);
    expect(auth.status()).toBe('signedIn');
    expect(auth.viewer()?.name).toBe('Tester');
  });

  it('accepts a redirect without state while a sign-in is pending', async () => {
    await startSignIn();
    await auth.handleRedirect('com.john.animewatchplanner://auth#access_token=new&expires_in=60', now);
    expect(auth.status()).toBe('signedIn');
  });

  it('ignores a redirect the user did not start (login CSRF)', async () => {
    await auth.start(now);
    await auth.handleRedirect('com.john.animewatchplanner://auth#access_token=evil&expires_in=60', now);
    expect(platform.saved).toBeNull();
    expect(auth.status()).toBe('signedOut');
  });

  it('ignores a redirect with another state', async () => {
    await startSignIn();
    await auth.handleRedirect('com.john.animewatchplanner://auth#access_token=evil&expires_in=60&state=other', now);
    expect(platform.saved).toBeNull();
  });

  it('ignores a redirect after the sign-in window', async () => {
    await startSignIn();
    await auth.handleRedirect('com.john.animewatchplanner://auth#access_token=late&expires_in=60', now + 16 * 60_000);
    expect(platform.saved).toBeNull();
  });

  it('finishes sign-in from the launch URL after a cold start', async () => {
    platform.pending = { state: 's1', startedAt: now };
    platform.launch = 'com.john.animewatchplanner://auth#access_token=cold&expires_in=60&state=s1';
    await auth.start(now);
    expect(platform.saved?.accessToken).toBe('cold');
    expect(auth.status()).toBe('signedIn');
  });

  it('goes to sign-in when secure storage cannot be read', async () => {
    platform.failRead = true;
    await auth.start(now);
    expect(auth.status()).toBe('signedOut');
    expect(auth.message()).toContain('sign in again');
  });

  it('signs out when the token expires while the app is open', async () => {
    platform.saved = { accessToken: 't', expiresAt: now + 1000 };
    await auth.start(now);
    expect(auth.accessToken(now + 1000)).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(auth.status()).toBe('signedOut');
  });

  it('shows the reason when sign-in fails', async () => {
    await startSignIn();
    await auth.handleRedirect('com.john.animewatchplanner://auth?error=access_denied', now);
    expect(auth.status()).toBe('signedOut');
    expect(auth.message()).toContain('access_denied');
    expect(platform.saved).toBeNull();
  });

  it('sign out forgets the token', async () => {
    platform.saved = { accessToken: 't', expiresAt: now + 1000 };
    await auth.start(now);
    await auth.signOut();
    expect(platform.saved).toBeNull();
    expect(auth.status()).toBe('signedOut');
    expect(auth.accessToken(now)).toBeNull();
  });

  it('closing the sign-in page returns to the sign-in screen', async () => {
    await auth.start(now);
    auth.status.set('signingIn');
    auth.cancelSignIn();
    expect(auth.status()).toBe('signedOut');
  });

  describe('when the device cannot delete the saved sign-in (task 1amndjnrp4z)', () => {
    const reopen = () => {
      const service = TestBed.runInInjectionContext(() => new AuthService());
      service.useFetch(viewerResponse(200, { data: { Viewer: { id: 7, name: 'Tester' } } }));
      return service;
    };

    it('signs out, says so, and does not sign in again on the next start', async () => {
      platform.saved = { accessToken: 't', sessionId: 's', expiresAt: now + 60_000 };
      await auth.start(now);
      platform.failDelete = true;
      await expect(auth.signOut()).resolves.toBeUndefined();
      expect(auth.status()).toBe('signedOut');
      expect(auth.message()).toBe(SIGN_OUT_RETRY_MESSAGE);
      expect(platform.saved).not.toBeNull();
      expect(platform.markedSession).toBe('s');

      platform.failDelete = false;
      const next = reopen();
      await next.start(now + 1);
      expect(next.status()).toBe('signedOut');
      expect(next.accessToken(now + 1)).toBeNull();
      expect(platform.saved).toBeNull();
      expect(platform.markedSession).toBeNull();
    });

    it('marks a legacy sign-in by its derived id and deletes it on the next start', async () => {
      platform.saved = { accessToken: 'legacy', expiresAt: now + 60_000 };
      await auth.start(now);
      platform.failDelete = true;
      await auth.signOut();
      expect(platform.markedSession).toEqual(expect.any(String));

      platform.failDelete = false;
      const next = reopen();
      await next.start(now + 1);
      expect(next.status()).toBe('signedOut');
      expect(platform.saved).toBeNull();
    });

    it('deletes a legacy sign-in even when its derived id differs from the marker (no crypto.subtle)', async () => {
      platform.saved = { accessToken: 'legacy', expiresAt: now + 60_000 };
      platform.markedSession = 'random-id-from-the-last-run';
      await auth.start(now);
      expect(auth.status()).toBe('signedOut');
      expect(platform.saved).toBeNull();
      expect(platform.markedSession).toBeNull();
    });

    it('keeps the user signed out while the deletion keeps failing', async () => {
      platform.saved = { accessToken: 't', sessionId: 's', expiresAt: now + 60_000 };
      platform.markedSession = 's';
      platform.failDelete = true;
      await auth.start(now);
      expect(auth.status()).toBe('signedOut');
      expect(auth.accessToken(now)).toBeNull();
      expect(platform.markedSession).toBe('s');
    });

    it('asks the user to sign out again when the marker cannot be written either', async () => {
      platform.saved = { accessToken: 't', sessionId: 's', expiresAt: now + 60_000 };
      await auth.start(now);
      platform.failDelete = true;
      platform.failMark = true;
      await auth.signOut();
      expect(auth.status()).toBe('signedOut');
      expect(auth.message()).toBe(SIGN_OUT_FAILED_MESSAGE);
    });

    it('keeps the sign-out message when an expired session cannot be deleted', async () => {
      platform.saved = { accessToken: 't', sessionId: 's', expiresAt: now + 60_000 };
      await auth.start(now);
      platform.failDelete = true;
      platform.failMark = true;
      await auth.expire();
      expect(auth.status()).toBe('signedOut');
      expect(auth.message()).toBe(SIGN_OUT_FAILED_MESSAGE);
    });

    it('never deletes a newer sign-in, even when the old marker could not be removed', async () => {
      platform.markedSession = 'old-session';
      const clear = vi.spyOn(platform, 'clearSignOut').mockRejectedValue(new Error('read-only'));
      const state = await startSignIn();
      await auth.handleRedirect(`com.john.animewatchplanner://auth#access_token=new&expires_in=60&state=${state}`, now);
      expect(auth.status()).toBe('signedIn');
      const next = reopen();
      await next.start(now + 1);
      expect(next.status()).toBe('signedIn');
      expect(platform.saved?.accessToken).toBe('new');
      expect(clear).toHaveBeenCalled();
    });

    it('signs in from a cold-start redirect while the marker of the old sign-in is still there', async () => {
      platform.saved = { accessToken: 'old', sessionId: 'old-session', expiresAt: now + 60_000 };
      platform.markedSession = 'old-session';
      platform.pending = { state: 'abc', startedAt: now };
      platform.launch = 'com.john.animewatchplanner://auth#access_token=new&expires_in=60&state=abc';
      await auth.start(now);
      expect(auth.status()).toBe('signedIn');
      expect(platform.saved?.accessToken).toBe('new');
      expect(platform.markedSession).toBeNull();
    });
  });
});
