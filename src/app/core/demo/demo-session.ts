import type { Viewer } from '../auth/anilist-viewer';

/** Stands in for the AniList token while the demo is open (6.4 Β). `anilistFetch` answers it inside the app. */
export const DEMO_TOKEN = 'demo';

/** The demo's user. AniList ids are positive, so the demo's files on the phone never meet a real account's. */
export const DEMO_VIEWER: Viewer = { id: -1, name: 'Demo' };

/** Whether an AniList call is the demo's: it is answered inside the app and never waits for AniList. */
export function isDemoCall(init: RequestInit | undefined): boolean {
  return new Headers(init?.headers).get('Authorization') === `Bearer ${DEMO_TOKEN}`;
}

export function isDemo(userId: number | null | undefined): boolean {
  return userId === DEMO_VIEWER.id;
}
