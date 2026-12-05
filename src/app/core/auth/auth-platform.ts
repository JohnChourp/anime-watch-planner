import { Injectable } from '@angular/core';
import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

import type { PendingSignIn, StoredToken } from './auth-redirect';

const TOKEN_KEY = 'anilist.token';
const PENDING_KEY = 'anilist.pending';
/**
 * "The user signed out of this sign-in, but its token could not be deleted then": holds that sign-in's session id, so
 * the next start deletes that token instead of signing in. A newer sign-in has another id and is never touched.
 */
const SIGN_OUT_FILE = 'anilist.sign-out-pending';
/** App-private files with no cloud backup, as the saved list. */
const DIR = Directory.LibraryNoCloud;

/** Thin wrapper over the native plugins, so AuthService can be tested without a device. */
@Injectable({ providedIn: 'root' })
export class AuthPlatform {
  private accessSet = false;

  async openSignIn(url: string): Promise<void> {
    await Browser.open({ url, presentationStyle: 'popover' });
  }

  async closeSignIn(): Promise<void> {
    try {
      await Browser.close();
    } catch {
      // Android closes the Custom Tab by itself when the app comes back.
    }
  }

  async onRedirect(handler: (url: string) => void): Promise<void> {
    await App.addListener('appUrlOpen', ({ url }) => handler(url));
  }

  /** The URL that cold-started the app, e.g. the sign-in redirect after Android killed the app. */
  async launchUrl(): Promise<string | null> {
    return (await App.getLaunchUrl())?.url ?? null;
  }

  async onSignInClosed(handler: () => void): Promise<void> {
    await Browser.addListener('browserFinished', handler);
  }

  async readToken(): Promise<StoredToken | null> {
    const value = await SecureStorage.get(TOKEN_KEY, false, false);
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      const { accessToken, expiresAt, sessionId } = value as Partial<StoredToken>;
      if (typeof accessToken === 'string' && typeof expiresAt === 'number') {
        return { accessToken, expiresAt, sessionId: typeof sessionId === 'string' ? sessionId : undefined };
      }
    }
    return null;
  }

  async writeToken(token: StoredToken): Promise<void> {
    await this.ensureAccess();
    await SecureStorage.set(TOKEN_KEY, { ...token }, false, false);
  }

  async deleteToken(): Promise<void> {
    await SecureStorage.remove(TOKEN_KEY, false);
  }

  /** Remembers which sign-in the user signed out of, so the next start deletes exactly that one. */
  async markSignOut(sessionId: string): Promise<void> {
    await Filesystem.writeFile({
      path: SIGN_OUT_FILE,
      directory: DIR,
      data: sessionId,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  }

  /** The sign-in the user signed out of when its token could not be deleted, or null. */
  async signedOutSession(): Promise<string | null> {
    try {
      // Listed first, so a start without a marker (the usual case) logs no "file does not exist" error.
      const { files } = await Filesystem.readdir({ path: '', directory: DIR });
      if (!files.some((file) => file.name === SIGN_OUT_FILE)) return null;
      const file = await Filesystem.readFile({ path: SIGN_OUT_FILE, directory: DIR, encoding: Encoding.UTF8 });
      return String(file.data) || null;
    } catch {
      return null; // No folder yet, or an unreadable marker.
    }
  }

  async clearSignOut(): Promise<void> {
    await Filesystem.deleteFile({ path: SIGN_OUT_FILE, directory: DIR });
  }

  /** Kept in secure storage, not memory, so it survives Android killing the app during sign-in. */
  async readPending(): Promise<PendingSignIn | null> {
    const value = await SecureStorage.get(PENDING_KEY, false, false);
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      const { state, startedAt } = value as Partial<PendingSignIn>;
      if (typeof state === 'string' && typeof startedAt === 'number') {
        return { state, startedAt };
      }
    }
    return null;
  }

  async writePending(pending: PendingSignIn): Promise<void> {
    await this.ensureAccess();
    await SecureStorage.set(PENDING_KEY, { ...pending }, false, false);
  }

  async deletePending(): Promise<void> {
    await SecureStorage.remove(PENDING_KEY, false);
  }

  private async ensureAccess(): Promise<void> {
    if (!this.accessSet) {
      // iOS Keychain: readable only while the phone is unlocked, never synced or restored to another device.
      await SecureStorage.setDefaultKeychainAccess(KeychainAccess.whenUnlockedThisDeviceOnly);
      this.accessSet = true;
    }
  }
}
