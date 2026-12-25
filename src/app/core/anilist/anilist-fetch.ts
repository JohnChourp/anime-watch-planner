import { demoAniList } from '../demo/demo-anilist';
import { isDemoCall } from '../demo/demo-session';

/**
 * The `fetch` of every AniList call. The demo's token decides (6.4 Β): a call that carries it is answered inside the
 * app and can never reach AniList.
 */
export const anilistFetch: typeof fetch = async (input, init) =>
  isDemoCall(init) ? demoAniList.answer(init?.body) : fetch(input, init);
