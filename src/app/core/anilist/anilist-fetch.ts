import { demoAniList } from '../demo/demo-anilist';
import { DEMO_TOKEN } from '../demo/demo-session';

/**
 * The `fetch` of every AniList call. The demo's token decides (6.4 Β): a call that carries it is answered inside the
 * app and can never reach AniList.
 */
export const anilistFetch: typeof fetch = async (input, init) => {
  const authorization = new Headers(init?.headers).get('Authorization');
  return authorization === `Bearer ${DEMO_TOKEN}` ? demoAniList.answer(init?.body) : fetch(input, init);
};
