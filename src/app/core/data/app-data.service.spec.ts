import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

import { ListService } from '../list/list.service';
import { ContentMarksService } from '../next/content-marks.service';
import { DeferralService } from '../next/deferral.service';
import { FeedbackService } from '../next/feedback.service';
import { RuleSettingsService } from '../next/rule-settings.service';

import {
  AppDataService,
  DataProblem,
  EXPORT_VERSION,
  MAX_IMPORT_BYTES,
  checkImportSize,
  readExportFile,
} from './app-data.service';

vi.mock('@capacitor/filesystem', () => ({
  Directory: { LibraryNoCloud: 'LIBRARY_NO_CLOUD', Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { readdir: vi.fn(), readFile: vi.fn(), writeFile: vi.fn(), rename: vi.fn(), deleteFile: vi.fn() },
}));
vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn() } }));

const fs = vi.mocked(Filesystem);
const share = vi.mocked(Share);
const settle = () => new Promise((resolve) => setTimeout(resolve));
const now = new Date(Date.UTC(2026, 11, 16, 10, 0));

/** The phone's files, by name; a write through a temporary file and a rename lands here too. */
let disk: Map<string, string>;

const SAVED = {
  'deferrals-7.json': { version: 1, deferrals: [{ mediaId: 2, notBefore: '2027-11-01', order: [], skip: [] }] },
  'content-marks-7.json': { version: 1, marks: [{ mediaId: 3, mark: 'filler' }] },
  'rule-settings-7.json': {
    version: 1,
    settings: {
      backlogIsPlanning: true,
      wholeFranchise: true,
      skipRecaps: true,
      waitForReleasing: true,
      sequelGapMonths: 12,
      lowScoreThreshold: 7,
      moodMonths: 3,
      averageScoreWeight: 'low',
    },
  },
  'feedback-7.json': {
    version: 1,
    hidden: [{ mediaId: 4, choice: 'not-interested', until: null }],
    log: [
      {
        at: '2026-12-10T10:00:00.000Z',
        mediaId: 4,
        choice: 'not-interested',
        place: 'main',
        rank: 1,
        rulesetVersion: 5,
        kind: 'new',
        ownSettings: true,
      },
    ],
  },
};

async function setup(userId: number | null = 7) {
  TestBed.configureTestingModule({});
  TestBed.overrideProvider(ListService, { useValue: { userId: signal(userId) } });
  const service = TestBed.inject(AppDataService);
  TestBed.tick();
  await settle();
  return service;
}

const exported = (service: AppDataService) => JSON.parse(service.exportText(now));

describe('AppDataService (B6.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    disk = new Map(Object.entries(SAVED).map(([name, value]) => [name, JSON.stringify(value)]));
    fs.readdir.mockImplementation(async () => ({ files: [...disk.keys()].map((name) => ({ name }) as never) }));
    fs.readFile.mockImplementation(async ({ path }) => ({ data: disk.get(path) as string }));
    fs.writeFile.mockImplementation(async ({ path, data }) => {
      disk.set(path, data as string);
      return { uri: `file:///${path}` };
    });
    fs.rename.mockImplementation(async ({ from, to }) => {
      disk.set(to, disk.get(from) as string);
      disk.delete(from);
    });
    fs.deleteFile.mockImplementation(async ({ path }) => {
      disk.delete(path);
    });
    share.share.mockResolvedValue({});
  });

  it('exports the four files of the account as they are saved, with no token and no list', async () => {
    const file = exported(await setup());
    expect(file).toMatchObject({ app: 'anime-watch-planner', exportVersion: EXPORT_VERSION, anilistUserId: 7 });
    expect(file.exportedAt).toBe(now.toISOString());
    expect(file.files).toEqual({
      deferrals: SAVED['deferrals-7.json'],
      'content-marks': SAVED['content-marks-7.json'],
      'rule-settings': SAVED['rule-settings-7.json'],
      feedback: SAVED['feedback-7.json'],
    });
    expect(JSON.stringify(file)).not.toMatch(/token|accessToken|anilist-list/i);
  });

  it('exports empty files when nothing is saved yet', async () => {
    disk.clear();
    const file = exported(await setup());
    expect(file.files.deferrals).toEqual({ version: 1, deferrals: [] });
    expect(file.files.feedback).toEqual({ version: 1, hidden: [], log: [] });
  });

  it('writes the file to the cache and opens the share sheet; closing the sheet is not an error', async () => {
    const service = await setup();
    share.share.mockRejectedValueOnce(new Error('Share canceled'));
    await service.export(now);
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'anime-planner-2026-12-16.json', directory: 'CACHE' }),
    );
    expect(share.share).toHaveBeenCalledWith({
      title: 'anime-planner-2026-12-16.json',
      files: ['file:///anime-planner-2026-12-16.json'],
    });
  });

  it('waits for the files to be read before an export (review 1 of #27)', async () => {
    TestBed.configureTestingModule({});
    TestBed.overrideProvider(ListService, { useValue: { userId: signal(7) } });
    const service = TestBed.inject(AppDataService);
    await service.export(now);
    const sent = JSON.parse(disk.get('anime-planner-2026-12-16.json') as string);
    expect(sent.files.deferrals).toEqual(SAVED['deferrals-7.json']);
  });

  it('puts back what an import already wrote when a later write fails (review 1 of #27)', async () => {
    const service = await setup();
    const file = exported(service);
    file.files.deferrals = { version: 1, deferrals: [] };
    file.files['content-marks'] = { version: 1, marks: [] };
    const write = fs.writeFile.getMockImplementation();
    fs.writeFile.mockImplementation(async (options) => {
      if (options.path === 'rule-settings-7.json.tmp' && !disk.has('failed-once')) {
        disk.set('failed-once', '');
        throw new Error('disk full');
      }
      return write!(options);
    });
    await expect(service.import(JSON.stringify(file), now)).rejects.toThrow(/put back as it was/);
    expect(JSON.parse(disk.get('deferrals-7.json') as string)).toEqual(SAVED['deferrals-7.json']);
    expect(JSON.parse(disk.get('content-marks-7.json') as string)).toEqual(SAVED['content-marks-7.json']);
    expect(
      TestBed.inject(DeferralService)
        .deferrals()
        ?.map((d) => d.mediaId),
    ).toEqual([2]);
  });

  it('keeps the first copy of an account and the newest, and deletes the ones between (review 2 of #27)', async () => {
    disk.set('before-import-7-1.json', '{}');
    disk.set('before-import-7-5.json', '{}');
    disk.set('before-import-71-2.json', '{}');
    disk.set('before-import-8-3.json', '{}');
    const service = await setup();
    await service.import(service.exportText(now), now);
    const copies = [...disk.keys()].filter((name) => name.startsWith('before-import-'));
    const kept = ['before-import-7-1.json', `before-import-7-${now.getTime()}.json`];
    expect(copies.sort()).toEqual([...kept, 'before-import-71-2.json', 'before-import-8-3.json'].sort());
  });

  it('says the copy holds the data when it cannot be put back either (review 2 of #27)', async () => {
    const service = await setup();
    const file = exported(service);
    file.files.deferrals = { version: 1, deferrals: [] };
    const write = fs.writeFile.getMockImplementation();
    let deferralWrites = 0;
    fs.writeFile.mockImplementation(async (options) => {
      if (options.path === 'rule-settings-7.json.tmp') throw new Error('disk full');
      if (options.path === 'deferrals-7.json.tmp' && ++deferralWrites > 1) throw new Error('still full');
      return write!(options);
    });
    const error = await service.import(JSON.stringify(file), now).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(DataProblem);
    expect((error as Error).message).toBe('disk full');
  });

  it('refuses to export while a file cannot be read', async () => {
    fs.readdir.mockRejectedValue(new Error('locked'));
    const service = await setup();
    expect(() => service.exportText(now)).toThrow(DataProblem);
  });

  it('import replaces every file with the one in the file, after keeping a copy of what was here', async () => {
    const service = await setup();
    const file = exported(service);
    file.files.deferrals = { version: 1, deferrals: [] };
    file.files['content-marks'] = { version: 1, marks: [{ mediaId: 9, mark: 'side' }] };
    await service.import(JSON.stringify(file), now);

    const copy = JSON.parse(disk.get(`before-import-7-${now.getTime()}.json`) as string);
    expect(copy.files.deferrals).toEqual(SAVED['deferrals-7.json']);
    expect(JSON.parse(disk.get('deferrals-7.json') as string)).toEqual({ version: 1, deferrals: [] });
    expect(JSON.parse(disk.get('content-marks-7.json') as string).marks).toEqual([{ mediaId: 9, mark: 'side' }]);
    expect(TestBed.inject(DeferralService).deferrals()).toEqual([]);
    expect(TestBed.inject(ContentMarksService).marks()).toEqual(new Map([[9, 'side']]));
    expect(TestBed.inject(RuleSettingsService).settings()?.sequelGapMonths).toBe(12);
    expect(TestBed.inject(FeedbackService).log()?.[0]).toMatchObject({ kind: 'new', ownSettings: true });
  });

  it('refuses a file of another account, of a newer version, or not of this app, and changes nothing', async () => {
    const service = await setup();
    const file = exported(service);
    const before = new Map(disk);
    const tries: [object | string, RegExp][] = [
      [{ ...file, anilistUserId: 8 }, /another AniList account/],
      [{ ...file, exportVersion: EXPORT_VERSION + 1 }, /newer version/],
      [{ ...file, app: 'other' }, /not a file exported/],
      ['not json', /not a file exported/],
      [{ ...file, files: { ...file.files, feedback: undefined } }, /not a file exported/],
      [{ ...file, files: { ...file.files, deferrals: { version: 2, deferrals: [] } } }, /could not be read/],
    ];
    for (const [text, message] of tries) {
      const attempt = service.import(typeof text === 'string' ? text : JSON.stringify(text), now);
      await expect(attempt).rejects.toThrow(message);
    }
    expect(disk).toEqual(before);
  });

  it('refuses a file too big to be an export (review 3 of #27)', () => {
    expect(() => checkImportSize(MAX_IMPORT_BYTES + 1)).toThrow(/not a file exported/);
    expect(() => checkImportSize(MAX_IMPORT_BYTES)).not.toThrow();
    expect(() => readExportFile(' '.repeat(MAX_IMPORT_BYTES + 1))).toThrow(DataProblem);
  });

  it('checks the export file shape on its own', () => {
    expect(() => readExportFile('{"app":"anime-watch-planner","exportVersion":1}')).toThrow(DataProblem);
  });

  it('needs a signed-in account', async () => {
    const service = await setup(null);
    expect(() => service.exportText(now)).toThrow(/List page first/);
    await expect(service.import('{}', now)).rejects.toThrow(/List page first/);
  });
});
