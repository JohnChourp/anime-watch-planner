import { anilistFetch } from '../anilist/anilist-fetch';
import { fetchViewer } from '../auth/anilist-viewer';
import {
  addEntry,
  fetchChanges,
  fetchDetails,
  fetchList,
  saveProgress,
  saveScore,
  saveStatus,
  saveValues,
  searchAnime,
} from '../list/anilist-list';
import { buildNextView } from '../next/next-view';
import { recommend } from '../next/recommend';
import { DEFAULT_RULE_SETTINGS } from '../next/rule-settings';

import { demoAniList } from './demo-anilist';
import { DEMO_TOKEN, DEMO_VIEWER } from './demo-session';

const list = () => fetchList(DEMO_TOKEN, DEMO_VIEWER.id, anilistFetch);
const found = (words: string) => searchAnime(DEMO_TOKEN, words, anilistFetch);
const byTitle = async (title: string) => (await list()).find(({ media }) => media.title.english === title)!;

describe('the demo (6.4 Β)', () => {
  const network = vi.fn<typeof fetch>();

  beforeEach(() => {
    network.mockReset().mockResolvedValue(new Response('{"data":{"Viewer":{"id":7,"name":"me"}}}'));
    vi.stubGlobal('fetch', network);
    demoAniList.reset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('answers every AniList call of the app without the network', async () => {
    const entries = await list();
    expect(entries).toHaveLength(19);
    expect(await fetchViewer(DEMO_TOKEN, anilistFetch)).toEqual(DEMO_VIEWER);
    expect(await fetchChanges(DEMO_TOKEN, DEMO_VIEWER.id, 0, anilistFetch)).toHaveLength(19);
    const { id } = await byTitle('Clockwork Orchard');
    expect(await saveStatus(DEMO_TOKEN, id, 'CURRENT', anilistFetch, {})).toMatchObject({ status: 'CURRENT' });
    expect(await saveProgress(DEMO_TOKEN, id, 3, anilistFetch, {})).toMatchObject({ progress: 3 });
    expect(await saveScore(DEMO_TOKEN, id, 8, anilistFetch, {})).toMatchObject({ score: 8, progress: 3 });
    const [found] = await searchAnime(DEMO_TOKEN, 'quiet PLANET', anilistFetch);
    expect(found.title.english).toBe('Quiet Planet Radio');
    expect(await addEntry(DEMO_TOKEN, found.id, 'PLANNING', anilistFetch)).toMatchObject({ status: 'PLANNING' });
    expect(await list()).toHaveLength(20);
    expect(network).not.toHaveBeenCalled();
  });

  it('sends any other sign-in to AniList', async () => {
    expect(await fetchViewer('real-token', anilistFetch)).toEqual({ id: 7, name: 'me' });
    expect(network).toHaveBeenCalledOnce();
  });

  it('completes a title on its last episode, as AniList does, but not a rewatch', async () => {
    const couriers = await byTitle('Moss Kingdom Couriers');
    const done = await saveProgress(DEMO_TOKEN, couriers.id, 13, anilistFetch, {});
    expect(done).toMatchObject({ status: 'COMPLETED', completedAt: { year: new Date().getFullYear() } });
    const rewatch = await byTitle('Snowfall Protocol');
    expect(await saveProgress(DEMO_TOKEN, rewatch.id, 12, anilistFetch, {})).toMatchObject({ status: 'REPEATING' });
  });

  it('takes a "Completed" back with its finish date and rewatch count (B1.6)', async () => {
    const couriers = await byTitle('Moss Kingdom Couriers');
    const { status, progress, repeat, startedAt } = couriers;
    await saveProgress(DEMO_TOKEN, couriers.id, 13, anilistFetch, {}, 'COMPLETED');
    const old = { status, progress, repeat, startedAt, completedAt: null };
    const none = { year: null, month: null, day: null };
    expect(await saveValues(DEMO_TOKEN, couriers.id, old, anilistFetch, {})).toMatchObject({
      ...old,
      completedAt: none,
    });
    expect(network).not.toHaveBeenCalled();
  });

  it('starts again from the same list', async () => {
    const { id } = await byTitle('Clockwork Orchard');
    await saveStatus(DEMO_TOKEN, id, 'DROPPED', anilistFetch, {});
    demoAniList.reset();
    expect(await byTitle('Clockwork Orchard')).toMatchObject({ status: 'PLANNING' });
  });

  it('has ids that no anime on AniList can have', async () => {
    for (const entry of await list()) {
      expect(Math.min(entry.id, entry.media.id)).toBeGreaterThan(2 ** 31);
      for (const { media } of entry.media.relations ?? []) expect(media.id).toBeGreaterThan(2 ** 31);
    }
  });

  it('refuses what is not in the demo', async () => {
    await expect(addEntry(DEMO_TOKEN, 999, 'PLANNING', anilistFetch)).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
  });

  it('gives "What next" something for every part of the page', async () => {
    const view = buildNextView(recommend(await list(), new Date(), DEFAULT_RULE_SETTINGS));
    const names = (items: { entry: { media: { title: { english: string | null } } } }[]) =>
      items.map(({ entry }) => entry.media.title.english);
    expect(view.main).not.toBeNull();
    expect(view.alternatives.map(({ mood }) => mood)).toEqual(['binge', 'short', 'new']);
    expect(names(view.waiting)).toEqual(['Paper Satellites: Second Orbit']);
    expect(names(view.coming)).toEqual(['Foxfire Observatory']);
    expect(view.airing.map(({ media }) => media.title.english)).toEqual(['Midnight Ramen Detectives']);
    expect(names(view.cleanup)).toEqual(['Lantern Harbor: Recollections']);
  });

  it('has a summary, a studio and an end date for the page of each anime (B1.2)', async () => {
    for (const { media } of [...(await list()), ...(await found('')).map((item) => ({ media: item }))]) {
      const { summary, studios, endDate } = await fetchDetails(DEMO_TOKEN, media.id, anilistFetch);
      expect(summary, media.title.english!).toMatch(/^\S[^<]+\S$/);
      expect(studios).toEqual(['Demo Studio']);
      expect(!!endDate?.year).toBe(media.status === 'FINISHED');
    }
    await expect(fetchDetails(DEMO_TOKEN, 999, anilistFetch)).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
  });

  it('draws its covers itself', async () => {
    for (const { media } of await list()) {
      expect(media.cover).toMatch(/^data:image\/svg\+xml,/);
      const svg = decodeURIComponent(media.cover!.split(',')[1]);
      expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror')).toBeNull();
    }
  });
});
