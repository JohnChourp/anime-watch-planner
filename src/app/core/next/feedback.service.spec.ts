import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Filesystem } from '@capacitor/filesystem';

import { ListService } from '../list/list.service';

import {
  FEEDBACK_LOG_LIMIT,
  FEEDBACK_VERSION,
  FeedbackService,
  notNowUntil,
  parse,
  serialize,
  type FeedbackLogEntry,
} from './feedback.service';
import { RULESET_VERSION } from './rule-settings';

vi.mock('@capacitor/filesystem', () => ({
  Directory: { LibraryNoCloud: 'LIBRARY_NO_CLOUD' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { readdir: vi.fn(), readFile: vi.fn(), writeFile: vi.fn(), rename: vi.fn() },
}));

const fs = vi.mocked(Filesystem);
const hasFile = (...names: string[]) =>
  fs.readdir.mockResolvedValue({ files: names.map((name) => ({ name }) as never) });
const settle = () => new Promise((resolve) => setTimeout(resolve));
const now = new Date(Date.UTC(2026, 11, 5, 20, 30));

function setup(userId: number | null) {
  TestBed.configureTestingModule({});
  TestBed.overrideProvider(ListService, { useValue: { userId: signal(userId) } });
  const service = TestBed.inject(FeedbackService);
  TestBed.tick();
  return service;
}

const written = () => JSON.parse(fs.writeFile.mock.calls.at(-1)?.[0].data as string);

describe('FeedbackService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fs.writeFile.mockResolvedValue({ uri: '' });
    fs.rename.mockResolvedValue();
  });

  it('is null until read, and empty without a file', async () => {
    hasFile();
    const service = setup(7);
    expect(service.hidden()).toBeNull();
    await settle();
    expect(service.hidden()).toEqual([]);
    expect(service.log()).toEqual([]);
  });

  it('holds "Not now" 30 days and "Not interested" for good, one per franchise, and logs each press', async () => {
    hasFile();
    const service = setup(7);
    await settle();
    await service.hide('not-now', 2, [1, 2, 3], { place: 'main', rank: 1 }, now);
    expect(service.hidden()).toEqual([{ mediaId: 2, choice: 'not-now', until: new Date(Date.UTC(2027, 0, 4)) }]);
    await service.hide('not-interested', 3, [1, 2, 3], { place: 'more', rank: 5 }, now);
    expect(service.hidden()).toEqual([{ mediaId: 3, choice: 'not-interested', until: null }]);
    await service.watched(9, { place: 'short', rank: 3 }, now);
    await service.undo(3, [1, 2, 3], now);
    expect(service.hidden()).toEqual([]);
    expect(fs.writeFile).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'feedback-7.json.tmp' }));
    const file = written();
    expect(file.version).toBe(FEEDBACK_VERSION);
    expect(file.log.map((e: FeedbackLogEntry) => [e.mediaId, e.choice, e.place, e.rank])).toEqual([
      [2, 'not-now', 'main', 1],
      [3, 'not-interested', 'more', 5],
      [9, 'already-watched', 'short', 3],
      [3, 'undo', null, null],
    ]);
    expect(file.log[0]).toMatchObject({ at: now.toISOString(), rulesetVersion: RULESET_VERSION });
  });

  it('reads a saved file and keeps what it can of a damaged one', async () => {
    hasFile('feedback-7.json');
    fs.readFile.mockResolvedValue({
      data: JSON.stringify({
        version: FEEDBACK_VERSION,
        hidden: [
          { mediaId: 4, choice: 'not-now', until: '2027-01-04' },
          { mediaId: 5, choice: 'not-interested', until: null },
          { mediaId: 6, choice: 'not-now', until: 'soon' },
          { mediaId: 'x', choice: 'not-interested' },
        ],
        log: [
          { at: now.toISOString(), mediaId: 4, choice: 'not-now', place: 'main', rank: 1, rulesetVersion: 5 },
          { at: now.toISOString(), mediaId: 4, choice: 'liked', place: 'main', rank: 1, rulesetVersion: 5 },
        ],
      }),
    });
    const service = setup(7);
    await settle();
    expect(service.hidden()).toEqual([
      { mediaId: 4, choice: 'not-now', until: new Date(Date.UTC(2027, 0, 4)) },
      { mediaId: 5, choice: 'not-interested', until: null },
    ]);
    expect(service.log()?.length).toBe(1);
  });

  it('refuses a file of another version, so it is kept aside', () => {
    expect(() => parse(JSON.stringify({ version: 99, hidden: [], log: [] }))).toThrow();
    expect(() => parse(JSON.stringify({ version: FEEDBACK_VERSION, hidden: {} }))).toThrow();
  });

  it('logs what the suggestion was, and keeps it through a read and a save, but an older press reads as before (B3.4)', async () => {
    hasFile();
    const service = setup(7);
    await settle();
    const where = { place: 'main' as const, rank: 1, kind: 'rewatch' as const, unlockedBy: 'deferral' as const };
    await service.hide('not-now', 2, [2], { ...where, ownSettings: true }, now);
    const saved = written();
    expect(saved.version).toBe(1);
    expect(saved.log[0]).toMatchObject({ kind: 'rewatch', unlockedBy: 'deferral', ownSettings: true });
    const old = {
      at: now.toISOString(),
      mediaId: 5,
      choice: 'not-interested',
      place: 'more',
      rank: 4,
      rulesetVersion: 5,
    };
    const wrong = { ...old, mediaId: 6, kind: 'sequel', unlockedBy: 'luck', ownSettings: 'yes' };
    const read = parse(JSON.stringify({ ...saved, log: [...saved.log, old, wrong] }));
    expect(read.log[0]).toMatchObject({ kind: 'rewatch', unlockedBy: 'deferral', ownSettings: true });
    expect(read.log[1]).toEqual(old);
    expect(read.log[2]).toEqual({ ...old, mediaId: 6 });
    expect(JSON.parse(serialize(read)).log[0]).toMatchObject({ kind: 'rewatch', unlockedBy: 'deferral' });
  });

  it('keeps only the newest presses', async () => {
    const log = Array.from({ length: FEEDBACK_LOG_LIMIT }, (_, i) => ({
      at: now.toISOString(),
      mediaId: i + 1,
      choice: 'already-watched' as const,
      place: 'more' as const,
      rank: null,
      rulesetVersion: 5,
    }));
    hasFile('feedback-7.json');
    fs.readFile.mockResolvedValue({ data: serialize({ hidden: [], log }) });
    const service = setup(7);
    await settle();
    await service.watched(5000, { place: 'main', rank: 1 }, now);
    const saved = written().log;
    expect(saved.length).toBe(FEEDBACK_LOG_LIMIT);
    expect(saved[0].mediaId).toBe(2);
    expect(saved.at(-1).mediaId).toBe(5000);
  });

  it('drops a "Not now" whose day has passed when it writes (review of #21)', async () => {
    hasFile('feedback-7.json');
    fs.readFile.mockResolvedValue({
      data: serialize({
        hidden: [
          { mediaId: 4, choice: 'not-now', until: new Date(Date.UTC(2026, 11, 1)) },
          { mediaId: 5, choice: 'not-now', until: new Date(Date.UTC(2027, 0, 1)) },
          { mediaId: 6, choice: 'not-interested', until: null },
        ],
        log: [],
      }),
    });
    const service = setup(7);
    await settle();
    await service.watched(9, { place: 'more', rank: 4 }, now);
    expect(written().hidden.map((h: { mediaId: number }) => h.mediaId)).toEqual([5, 6]);
  });

  it('"Not now" ends on a UTC day 30 days on', () => {
    expect(notNowUntil(new Date(Date.UTC(2026, 11, 31, 23, 59)))).toEqual(new Date(Date.UTC(2027, 0, 30)));
  });
});
