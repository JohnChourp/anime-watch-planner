import type { ContentRole } from '../list/franchise';

import { arrangeFranchise, recommend } from './recommend';
import { DEFAULT_RULE_SETTINGS, RULESET_VERSION, type HiddenFranchise, type RuleSettings } from './rule-settings';
import { rel, testEntry, type TestEntry } from './test-entries';

const now = new Date(Date.UTC(2026, 11, 5));
const run = (
  entries: ReturnType<typeof testEntry>[],
  settings: Partial<RuleSettings> = {},
  deferrals = [],
  marks: ReadonlyMap<number, ContentRole> = new Map(),
) => recommend(entries, now, { ...DEFAULT_RULE_SETTINGS, ...settings }, deferrals, marks);
const ids = (items: { entry: { media: { id: number } } }[]) => items.map((item) => item.entry.media.id);

/** A franchise of three seasons: 1 → 2 → 3. */
type Season = Omit<TestEntry, 'id'>;
const seasons = (s1: Season, s2: Season, s3?: Season) => [
  testEntry({ ...s1, id: 1, relations: [rel(2, 'SEQUEL')] }),
  testEntry({ ...s2, id: 2, relations: [rel(1, 'PREQUEL'), ...(s3 ? [rel(3, 'SEQUEL', 2021)] : [])] }),
  ...(s3 ? [testEntry({ ...s3, id: 3, year: 2021, relations: [rel(2, 'PREQUEL')] })] : []),
];

describe('recommend', () => {
  it('carries the version of the rule set', () => {
    expect(run([]).rulesetVersion).toBe(RULESET_VERSION);
  });

  it('IN-1: only Watching, Planning and Paused are candidates', () => {
    const result = run([
      testEntry({ id: 1, status: 'PLANNING' }),
      testEntry({ id: 2, status: 'CURRENT', progress: 2 }),
      testEntry({ id: 3, status: 'PAUSED', progress: 1 }),
      testEntry({ id: 4, status: 'COMPLETED', score: 9 }),
      testEntry({ id: 5, status: 'DROPPED' }),
      testEntry({ id: 6, status: 'REPEATING' }),
    ]);
    expect(ids(result.ranked).sort()).toEqual([1, 2, 3]);
  });

  it('AV-1: not released yet goes only to Coming', () => {
    const result = run([testEntry({ id: 1, mediaStatus: 'NOT_YET_RELEASED' })]);
    expect(result.ranked).toEqual([]);
    expect(result.coming.map((c) => [c.entry.media.id, c.rule])).toEqual([[1, 'AV-1']]);
  });

  it('AV-2 with IN-3: still airing waits, unless watched weekly, which is listed apart; Watching at 0 is a backlog', () => {
    const entries = [
      testEntry({ id: 1, status: 'PLANNING', mediaStatus: 'RELEASING' }),
      testEntry({ id: 2, status: 'CURRENT', progress: 0, mediaStatus: 'RELEASING' }),
      testEntry({ id: 3, status: 'CURRENT', progress: 4, mediaStatus: 'RELEASING' }),
    ];
    const result = run(entries);
    expect(ids(result.ranked)).toEqual([]);
    expect(result.airing.map((entry) => entry.media.id)).toEqual([3]);
    expect(result.coming.map((c) => [c.entry.media.id, c.rule])).toEqual([
      [1, 'AV-2'],
      [2, 'AV-2'],
    ]);
    expect(run(entries, { backlogIsPlanning: false }).airing.map((entry) => entry.media.id)).toEqual([2, 3]);
    // AV-2 off: airing makes no difference, so the one being watched is an ordinary candidate and comes first.
    const off = run(entries, { waitForReleasing: false });
    expect(ids(off.ranked)).toEqual([3, 1, 2]);
    expect(off.airing).toEqual([]);
  });

  it('AV-2: a paused show that still airs waits in Coming, it is not "Airing weekly"', () => {
    const result = run([testEntry({ id: 1, status: 'PAUSED', progress: 4, mediaStatus: 'RELEASING' })]);
    expect(result.airing).toEqual([]);
    expect(result.coming.map((c) => [c.entry.media.id, c.rule])).toEqual([[1, 'AV-2']]);
  });

  it('CT-1: a recap (AniList SUMMARY) is never suggested and is listed for cleanup', () => {
    const entries = [
      testEntry({ id: 1, status: 'PLANNING', relations: [rel(2, 'SUMMARY')] }),
      testEntry({ id: 2, status: 'PLANNING', format: 'MOVIE' }),
    ];
    const result = run(entries);
    expect(ids(result.ranked)).toEqual([1]);
    expect(result.leftOut.map((e) => [e.entry.media.id, e.role, e.marked])).toEqual([[2, 'recap', false]]);
    expect(result.ranked[0].plan.map((p) => p.mediaId)).toEqual([1]);
    expect(run(entries, { skipRecaps: false }).leftOut).toEqual([]);
  });

  it("CT-1 with 5.9: the user's mark beats AniList; recap and filler leave the plan and the count, side stays", () => {
    const entries = [
      testEntry({ id: 1, status: 'COMPLETED', score: 8, completed: [2020, 1, 1], relations: [rel(2, 'SEQUEL')] }),
      testEntry({ id: 2, status: 'PLANNING', relations: [rel(1, 'PREQUEL'), rel(3, 'SIDE_STORY'), rel(4, 'SUMMARY')] }),
      testEntry({ id: 3, status: 'PLANNING', format: 'OVA', episodes: 2 }),
      testEntry({ id: 4, status: 'PLANNING', format: 'MOVIE', episodes: 1 }),
    ];
    const plain = run(entries, { sequelGapMonths: 0 });
    expect(plain.ranked[0].plan.map((p) => [p.mediaId, p.role, p.marked])).toEqual([
      [2, null, false],
      [3, 'side', false],
    ]);
    expect(plain.ranked[0].episodes).toBe(14);

    // The user says the OVA is filler and the "recap" movie is the main story.
    const marked = run(
      entries,
      { sequelGapMonths: 0 },
      [],
      new Map([
        [3, 'filler'],
        [4, 'main'],
      ]),
    );
    expect(marked.ranked[0].plan.map((p) => [p.mediaId, p.role, p.marked])).toEqual([
      [2, null, false],
      [4, 'main', true],
    ]);
    expect(marked.ranked[0].episodes).toBe(13);
    expect(marked.leftOut.map((e) => [e.entry.media.id, e.role, e.marked])).toEqual([[3, 'filler', true]]);
  });

  it('FR-5 and FR-1: a new franchise is one suggestion with every season, without a time limit', () => {
    const result = run(seasons({ status: 'PLANNING' }, { status: 'PLANNING' }, { status: 'PLANNING' }));
    expect(result.ranked).toHaveLength(1);
    const [pick] = result.ranked;
    expect(pick.kind).toBe('new');
    expect(pick.entry.media.id).toBe(1);
    expect(pick.plan.map((p) => p.mediaId)).toEqual([1, 2, 3]);
    expect(pick.episodes).toBe(36);
    expect(pick.minutes).toBe(36 * 24);
    expect(ids(run(seasons({}, {}, {}), { wholeFranchise: false }).ranked).sort()).toEqual([1, 2, 3]);
  });

  it('FR-3 and FR-4: a sequel waits 2 years after the last finished season, with the day it unlocks', () => {
    const result = run(seasons({ status: 'COMPLETED', score: 9, completed: [2025, 6, 10] }, { status: 'PLANNING' }));
    expect(result.ranked).toEqual([]);
    expect(result.waiting).toHaveLength(1);
    const [waiting] = result.waiting;
    expect(waiting.rule).toBe('FR-3');
    expect(waiting.entry.media.id).toBe(2);
    expect(waiting.lastCompletedAt).toEqual(new Date(Date.UTC(2025, 5, 10)));
    expect(waiting.unlocksAt).toEqual(new Date(Date.UTC(2027, 5, 10)));
  });

  it('FR-3: after 2 years the sequel comes as a rewatch from the start plus the new season', () => {
    const result = run(
      seasons(
        { status: 'COMPLETED', score: 9, completed: [2024, 1, 10], episodes: 24 },
        { status: 'PLANNING', episodes: 12 },
      ),
    );
    const [pick] = result.ranked;
    expect(pick.kind).toBe('rewatch');
    expect(pick.unlockedBy).toBe('sequel-gap');
    expect(pick.plan.map((p) => [p.mediaId, p.rewatch])).toEqual([
      [1, true],
      [2, false],
    ]);
    expect(pick.episodes).toBe(36);
    expect(pick.franchiseScore).toBe(9);
  });

  it('FR-3 holds back only what the user has not started, and can be turned off', () => {
    const started = seasons(
      { status: 'COMPLETED', score: 9, completed: [2026, 10, 1] },
      { status: 'CURRENT', progress: 5 },
    );
    const [pick] = run(started).ranked;
    expect(pick.kind).toBe('continue');
    expect(pick.episodes).toBe(7); // 12 − 5 watched
    const off = run(seasons({ status: 'COMPLETED', score: 9, completed: [2026, 10, 1] }, { status: 'PLANNING' }), {
      sequelGapMonths: 0,
    });
    expect(off.ranked.map((s) => [s.entry.media.id, s.kind, s.unlockedBy])).toEqual([[2, 'continue', undefined]]);
    expect(pick.unlockedBy).toBeUndefined();
  });

  it('FR-3 never unlocks too soon: an unknown day counts as the last day of the month', () => {
    const result = run(seasons({ status: 'COMPLETED', score: 9, completed: [2024, 12] }, { status: 'PLANNING' }));
    expect(result.waiting[0].unlocksAt).toEqual(new Date(Date.UTC(2026, 11, 31)));
  });

  it('DF-1: a deferral overrides the 2-year rule both ways (JUJUTSU KAISEN, not before 2027-11-01)', () => {
    const jjk = seasons({ status: 'COMPLETED', score: 10, completed: [2021, 3, 27] }, { status: 'PLANNING' });
    const notBefore = new Date(Date.UTC(2027, 10, 1));
    const held = recommend(jjk, now, DEFAULT_RULE_SETTINGS, [{ mediaId: 2, notBefore }]);
    expect(held.ranked).toEqual([]);
    expect(held.waiting.map((w) => [w.rule, w.unlocksAt])).toEqual([['DF-1', notBefore]]);

    const recent = seasons({ status: 'COMPLETED', score: 10, completed: [2026, 9, 1] }, { status: 'PLANNING' });
    const open = recommend(recent, now, DEFAULT_RULE_SETTINGS, [
      { mediaId: 1, notBefore: new Date(Date.UTC(2026, 0, 1)) },
    ]);
    expect(open.ranked.map((s) => [s.kind, s.unlockedBy])).toEqual([['rewatch', 'deferral']]);
  });

  it('FR-6: a piece missing from the list is flagged in the plan', () => {
    const entries = [
      testEntry({ id: 1, status: 'PLANNING', relations: [rel(2, 'SEQUEL', 2021, { episodes: 13 })] }),
      testEntry({ id: 3, status: 'PLANNING', year: 2022, relations: [rel(2, 'PREQUEL', 2021, { episodes: 13 })] }),
    ];
    const [pick] = run(entries).ranked;
    expect(pick.plan.map((p) => [p.mediaId, p.missing])).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);
    expect(pick.episodes).toBe(37);
  });

  it('FR-1: a piece already started is continued and comes first, even in a franchise with nothing finished', () => {
    const result = run([
      testEntry({ id: 10, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 1, status: 'PLANNING', genres: ['Action'] }),
      testEntry({ id: 2, status: 'CURRENT', progress: 7, episodes: 20 }),
    ]);
    expect(result.ranked.map((s) => [s.entry.media.id, s.kind])).toEqual([
      [2, 'continue'],
      [1, 'new'],
    ]);
  });

  it('FR-1: a season watched week by week keeps its franchise in progress for the other pieces', () => {
    const result = run(
      seasons(
        { status: 'COMPLETED', score: 9, completed: [2026, 6, 1] },
        { status: 'CURRENT', progress: 5, mediaStatus: 'RELEASING' },
        { status: 'PLANNING', format: 'MOVIE', episodes: 1 },
      ),
    );
    expect(result.airing.map((entry) => entry.media.id)).toEqual([2]);
    expect(result.waiting).toEqual([]);
    expect(result.ranked.map((s) => [s.entry.media.id, s.kind])).toEqual([[3, 'continue']]);
  });

  it('FR-2 holds among started pieces too: a franchise scored 10 before one scored 7', () => {
    const result = run([
      testEntry({ id: 50, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 1, status: 'COMPLETED', score: 7, relations: [rel(2, 'SEQUEL')] }),
      testEntry({ id: 2, status: 'CURRENT', progress: 3, genres: ['Action'], relations: [rel(1, 'PREQUEL')] }),
      testEntry({ id: 3, status: 'COMPLETED', score: 10, relations: [rel(4, 'SEQUEL')] }),
      testEntry({ id: 4, status: 'CURRENT', progress: 2, relations: [rel(3, 'PREQUEL')] }),
    ]);
    expect(result.ranked[0].value).toBeLessThan(result.ranked[1].value);
    expect(ids(result.ranked)).toEqual([4, 2]);
  });

  it('IN-3 off: Watching at 0 episodes counts as started, so it is continued and comes first', () => {
    const entries = [
      testEntry({ id: 10, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 1, status: 'PLANNING', genres: ['Action'] }),
      testEntry({ id: 2, status: 'CURRENT', progress: 0 }),
    ];
    expect(run(entries).ranked.map((s) => [s.entry.media.id, s.kind])).toEqual([
      [1, 'new'],
      [2, 'new'],
    ]);
    expect(run(entries, { backlogIsPlanning: false }).ranked.map((s) => [s.entry.media.id, s.kind])).toEqual([
      [2, 'continue'],
      [1, 'new'],
    ]);
  });

  it('OUT-3: a franchise held by the 2-year rule lists every piece it holds back', () => {
    const result = run(
      seasons(
        { status: 'COMPLETED', score: 9, completed: [2026, 6, 1] },
        { status: 'PLANNING' },
        { status: 'CURRENT', progress: 0 },
      ),
    );
    expect(result.ranked).toEqual([]);
    expect(result.waiting.map((w) => [w.entry.media.id, w.unlocksAt.toISOString().slice(0, 10)])).toEqual([
      [2, '2028-06-01'],
      [3, '2028-06-01'],
    ]);
  });

  it('the suggested piece alone has its own length, without the rewatch or the pieces after it', () => {
    const [pick] = run(
      seasons(
        { status: 'COMPLETED', score: 9, completed: [2023, 1, 1] },
        { status: 'PLANNING', episodes: 1, duration: 100, format: 'MOVIE' },
        { status: 'PLANNING', episodes: null },
      ),
    ).ranked;
    expect(pick.kind).toBe('rewatch');
    expect(pick.minutes).toBeNull();
    expect(pick.nextPart).toEqual({ episodes: 1, episodesKnown: true, minutes: 100 });
  });

  it('FR-6: missing pieces after the last listed one do not count in the length', () => {
    const entries = [
      testEntry({
        id: 1,
        status: 'CURRENT',
        progress: 2,
        relations: [
          rel(2, 'SEQUEL', 2021, { episodes: 1, format: 'MOVIE' }),
          rel(3, 'SIDE_STORY', 2022, { episodes: 1 }),
        ],
      }),
    ];
    const [pick] = run(entries).ranked;
    expect(pick.plan.map((p) => p.missing)).toEqual([false, true, true]);
    expect(pick.episodes).toBe(10);
    expect(pick.minutes).toBe(240);
  });

  it('ranks by taste: liked genres first', () => {
    const result = run([
      testEntry({ id: 10, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 11, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 12, status: 'COMPLETED', score: 5, genres: ['Romance'] }),
      testEntry({ id: 1, genres: ['Romance'] }),
      testEntry({ id: 2, genres: ['Action'] }),
    ]);
    expect(ids(result.ranked)).toEqual([2, 1]);
    expect(result.ranked[0].matches[0].name).toBe('Action');
  });

  it('TA-4: AniList average counts a little, and not at all when off', () => {
    const entries = [
      testEntry({ id: 10, status: 'COMPLETED', score: 8 }),
      testEntry({ id: 1, averageScore: 60 }),
      testEntry({ id: 2, averageScore: 90 }),
    ];
    const low = run(entries);
    expect(ids(low.ranked)).toEqual([2, 1]);
    expect(low.ranked[0].value).toBeCloseTo(0.1 * (9 - 8));
    expect(run(entries, { averageScoreWeight: 'off' }).ranked.map((s) => s.value)).toEqual([0, 0]);
  });

  it('FR-2: a franchise scored 7 never ranks above one scored 10, even with a better taste fit', () => {
    const entries = [
      testEntry({ id: 50, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      testEntry({ id: 51, status: 'COMPLETED', score: 10, genres: ['Action'] }),
      // Franchise A, scored 7, Action sequel.
      testEntry({ id: 1, status: 'COMPLETED', score: 7, completed: [2020, 1, 1], relations: [rel(2, 'SEQUEL')] }),
      testEntry({ id: 2, genres: ['Action'], relations: [rel(1, 'PREQUEL')] }),
      // Franchise B, scored 10, sequel of no known genre.
      testEntry({ id: 3, status: 'COMPLETED', score: 10, completed: [2020, 1, 1], relations: [rel(4, 'SEQUEL')] }),
      testEntry({ id: 4, relations: [rel(3, 'PREQUEL')] }),
    ];
    const result = run(entries);
    expect(ids(result.ranked)).toEqual([4, 2]);
    expect(result.ranked.map((s) => s.franchiseScore)).toEqual([10, 7]);
  });

  it('FR-3 with no finish date on AniList counts from the last change of the entry, so it never unlocks at once', () => {
    const lastChange = Date.UTC(2026, 10, 20) / 1000;
    const result = run(seasons({ status: 'COMPLETED', score: 9, updatedAt: lastChange }, { status: 'PLANNING' }));
    expect(result.ranked).toEqual([]);
    expect(result.waiting.map((w) => [w.rule, w.unlocksAt, w.lastCompletedEstimated])).toEqual([
      ['FR-3', new Date(Date.UTC(2028, 10, 20)), true],
    ]);
  });

  it('FR-1: a season in progress is the start, even after a forgotten Planning season', () => {
    const result = run(
      seasons(
        { status: 'COMPLETED', score: 9, completed: [2026, 6, 1] },
        { status: 'PLANNING' },
        { status: 'CURRENT', progress: 5 },
      ),
    );
    expect(result.waiting).toEqual([]);
    expect(result.ranked.map((s) => [s.entry.media.id, s.kind, s.episodes])).toEqual([[3, 'continue', 7]]);
  });

  it('a piece the user is rewatching now counts only its episodes left', () => {
    const [pick] = run(
      seasons({ status: 'REPEATING', progress: 4, score: 9, completed: [2023, 1, 1] }, { status: 'PLANNING' }),
    ).ranked;
    expect(pick.kind).toBe('rewatch');
    expect(pick.plan.map((p) => [p.mediaId, p.rewatch])).toEqual([
      [1, true],
      [2, false],
    ]);
    expect(pick.episodes).toBe(8 + 12);
  });

  it('DF-1: with two deferrals on one franchise, the later date holds', () => {
    const franchise = seasons({ status: 'COMPLETED', score: 10, completed: [2021, 3, 27] }, { status: 'PLANNING' });
    const later = new Date(Date.UTC(2027, 10, 1));
    const result = recommend(franchise, now, DEFAULT_RULE_SETTINGS, [
      { mediaId: 1, notBefore: new Date(Date.UTC(2026, 0, 1)) },
      { mediaId: 2, notBefore: later },
    ]);
    expect(result.waiting.map((w) => [w.rule, w.unlocksAt])).toEqual([['DF-1', later]]);
  });
  it("DF-1: the deferral's own order and skipped pieces shape the plan, even after its date (JUJUTSU KAISEN)", () => {
    // 10 is the movie before season 1 (a PREQUEL on AniList), 4 a side-story movie the user skips.
    const done = { status: 'COMPLETED' as const, score: 10, completed: [2024, 11, 24] as [number, number, number] };
    const jjk = [
      testEntry({ ...done, id: 10, format: 'MOVIE', episodes: 1, relations: [rel(1, 'SEQUEL')] }),
      testEntry({ ...done, id: 1, relations: [rel(10, 'PREQUEL'), rel(2, 'SEQUEL', 2023)] }),
      testEntry({
        ...done,
        id: 2,
        year: 2023,
        relations: [rel(1, 'PREQUEL'), rel(3, 'SEQUEL', 2026), rel(4, 'SIDE_STORY', 2024, { format: 'MOVIE' })],
      }),
      testEntry({ id: 3, year: 2026, relations: [rel(2, 'PREQUEL', 2023)] }),
    ];
    const plan = (deferrals: Parameters<typeof recommend>[3], at = new Date(Date.UTC(2027, 10, 2))) =>
      recommend(jjk, at, DEFAULT_RULE_SETTINGS, deferrals).ranked[0].plan.map((p) => p.mediaId);
    expect(plan([])).toEqual([10, 1, 2, 4, 3]);

    const deferral = { mediaId: 3, notBefore: new Date(Date.UTC(2027, 10, 1)), order: [1, 10, 2, 3], skip: [4] };
    const held = recommend(jjk, now, DEFAULT_RULE_SETTINGS, [deferral]);
    expect(held.ranked).toEqual([]);
    expect(held.waiting.map((w) => [w.entry.media.id, w.rule, w.franchiseKey])).toEqual([[3, 'DF-1', 1]]);
    expect(plan([deferral])).toEqual([1, 10, 2, 3]);
    const [pick] = recommend(jjk, new Date(Date.UTC(2027, 10, 2)), DEFAULT_RULE_SETTINGS, [deferral]).ranked;
    expect(pick.kind).toBe('rewatch');
    expect(pick.franchiseKey).toBe(1);
    expect(pick.episodes).toBe(12 + 1 + 12 + 12);
  });

  it('DF-1: ordered pieces take the places they had, so pieces outside the order keep theirs', () => {
    const item = (mediaId: number) => ({
      mediaId,
      entry: null,
      title: { romaji: null, english: null },
      format: null,
      recap: false,
      role: null,
      position: mediaId,
    });
    const items = [1, 2, 3, 4].map(item);
    const deferral = { mediaId: 1, notBefore: now };
    expect(arrangeFranchise(items, { ...deferral, order: [3, 1] }).map((i) => [i.mediaId, i.position])).toEqual([
      [3, 1],
      [2, 2],
      [1, 3],
      [4, 4],
    ]);
    expect(arrangeFranchise(items, { ...deferral, skip: [2] }).map((i) => i.mediaId)).toEqual([1, 3, 4]);
    expect(arrangeFranchise(items).map((i) => i.mediaId)).toEqual([1, 2, 3, 4]);
  });
  it('FB-1: "Not now" moves a franchise out of the ranking until its day, then it comes back', () => {
    const entries = [...seasons({}, {}), testEntry({ id: 9 })];
    const until = new Date(Date.UTC(2027, 0, 4));
    // Season 2 named, so the whole franchise 1 → 2 is held.
    const hidden: HiddenFranchise[] = [{ mediaId: 2, choice: 'not-now', until }];
    const held = recommend(entries, now, DEFAULT_RULE_SETTINGS, [], new Map(), hidden);
    expect(ids(held.ranked)).toEqual([9]);
    expect(ids(held.notNow)).toEqual([1]);
    expect(held.notNow[0].notNowUntil).toEqual(until);
    expect(held.hidden).toEqual([]);
    const later = recommend(entries, until, DEFAULT_RULE_SETTINGS, [], new Map(), hidden);
    expect(ids(later.ranked).sort()).toEqual([1, 9]);
    expect(later.notNow).toEqual([]);
  });

  it('FB-1: "Not interested" keeps a franchise out of suggestions and Waiting, and lists it to undo', () => {
    const thisYear = now.getUTCFullYear();
    const entries = [
      ...seasons({ status: 'COMPLETED', score: 9, completed: [thisYear, 1, 1] }, {}),
      testEntry({ id: 9 }),
      testEntry({ id: 8 }),
    ];
    const hidden: HiddenFranchise[] = [
      { mediaId: 1, choice: 'not-interested', until: null },
      { mediaId: 8, choice: 'not-now', until: new Date(Date.UTC(2026, 11, 1)) }, // already over
    ];
    const result = recommend(entries, now, DEFAULT_RULE_SETTINGS, [], new Map(), hidden);
    expect(ids(result.ranked).sort()).toEqual([8, 9]);
    expect(result.waiting).toEqual([]);
    expect(ids(result.hidden)).toEqual([1]);
    expect(result.notNow).toEqual([]);
  });

  it('FB-1: the newest feedback on a franchise counts', () => {
    const entries = seasons({}, {});
    const result = recommend(entries, now, DEFAULT_RULE_SETTINGS, [], new Map(), [
      { mediaId: 1, choice: 'not-interested', until: null },
      { mediaId: 2, choice: 'not-now', until: new Date(Date.UTC(2027, 0, 4)) },
    ]);
    expect(ids(result.notNow)).toEqual([1]);
    expect(result.hidden).toEqual([]);
  });
});
