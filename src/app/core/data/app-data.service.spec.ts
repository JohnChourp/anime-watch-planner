import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

import { AuthPlatform } from '../auth/auth-platform';
import { AuthService } from '../auth/auth.service';
import { ListViewService } from '../list/list-view.service';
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

/** The shown account, the sign-in and the saved list, as "Delete data on this phone" (6.2) sees them. */
let account: ReturnType<typeof signal<number | null>>;
const signIn = {
  message: signal<string | null>(null),
  signOut: vi.fn(),
  startDemo: vi.fn(),
  deletePending: vi.fn(),
  deleteSaved: vi.fn(),
};

function provide(userId: number | null) {
  account = signal<number | null>(userId);
  signIn.message.set(null);
  signIn.signOut.mockReset().mockImplementation(async () => account.set(null));
  signIn.deletePending.mockReset().mockResolvedValue(undefined);
  signIn.deleteSaved.mockReset().mockResolvedValue(undefined);
  TestBed.configureTestingModule({});
  TestBed.overrideProvider(ListService, { useValue: { userId: account, deleteSaved: signIn.deleteSaved } });
  signIn.startDemo.mockReset().mockImplementation(() => account.set(-1));
  const { message, signOut, startDemo } = signIn;
  TestBed.overrideProvider(AuthService, { useValue: { message, signOut, startDemo } });
  TestBed.overrideProvider(AuthPlatform, { useValue: { deletePending: signIn.deletePending } });
}

async function setup(userId: number | null = 7) {
  provide(userId);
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

  it('opens the demo as new, and leaves the files of real accounts alone (6.4 Β)', async () => {
    const service = await setup(null);
    const old = ['deferrals--1.json', 'feedback--1.damaged-5.json', 'before-import--1-9.json', 'feedback--1.json.tmp'];
    for (const name of old) disk.set(name, '{}');
    disk.set('deferrals-17.json', 'kept');
    await service.startDemo();
    expect(signIn.startDemo).toHaveBeenCalledOnce();
    expect([...disk.keys()].sort()).toEqual([...Object.keys(SAVED), 'deferrals-17.json'].sort());
    TestBed.tick();
    await settle();
    expect(exported(service)).toMatchObject({ anilistUserId: -1, files: { deferrals: { deferrals: [] } } });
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
    provide(7);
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

describe('AppDataService, delete data on this phone (6.2)', () => {
  /** Files of two accounts, with every kind the app writes, and files that are not the app's own. */
  const ours = [
    'deferrals-7.json',
    'deferrals-7.json.tmp',
    'deferrals-7.damaged-1.json',
    'content-marks-7.json',
    'rule-settings-7.json',
    'feedback-7.json',
    'feedback-8.json',
    'before-import-7-1.json',
    'before-import-8-2.json',
  ];
  let cache: Set<string>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    disk = new Map([...ours, 'profileInstalled', 'anilist.sign-out-pending'].map((name) => [name, '{}']));
    for (const [name, value] of Object.entries(SAVED)) disk.set(name, JSON.stringify(value));
    cache = new Set(['anime-planner-2026-12-16.json', 'anime-planner-2026-12-17.json', 'other.json']);
    fs.readdir.mockImplementation(async ({ directory }) => ({
      files: [...(directory === 'CACHE' ? cache : disk.keys())].map((name) => ({ name }) as never),
    }));
    fs.readFile.mockImplementation(async ({ path }) => ({ data: disk.get(path) as string }));
    fs.writeFile.mockImplementation(async ({ path, data }) => {
      disk.set(path, data as string);
      return { uri: path };
    });
    fs.rename.mockImplementation(async ({ from, to }) => {
      disk.set(to, disk.get(from) as string);
      disk.delete(from);
    });
    fs.deleteFile.mockImplementation(async ({ path, directory }) => {
      if (directory === 'CACHE') cache.delete(path);
      else disk.delete(path);
    });
  });

  it('deletes the files of every account, the copies and the exports, and nothing else; then signs out', async () => {
    const service = await setup();
    signIn.signOut.mockImplementation(async () => {
      expect([...disk.keys()].filter((name) => ours.includes(name))).toEqual([]);
      account.set(null);
    });
    await service.deleteAll();
    // The sign-out marker stays: it makes the next start finish a sign-out whose token could not be deleted.
    expect([...disk.keys()].sort()).toEqual(['anilist.sign-out-pending', 'profileInstalled']);
    expect([...cache]).toEqual(['other.json']);
    expect(signIn.signOut).toHaveBeenCalledOnce();
    expect(signIn.deletePending).toHaveBeenCalledOnce();
    expect(signIn.deleteSaved).toHaveBeenCalledOnce();
  });

  it('in the demo deletes only what the demo saved (6.4 Β)', async () => {
    provide(-1);
    disk.set('deferrals--1.json', JSON.stringify(SAVED['deferrals-7.json']));
    disk.set('before-import--1-5.json', '{}');
    const before = [...disk.keys()].filter((name) => !name.includes('--1'));
    const exports = [...cache];
    const service = TestBed.inject(AppDataService);
    TestBed.tick();
    await settle();
    await service.deleteAll();
    expect([...disk.keys()]).toEqual(before);
    expect(before).toContain('deferrals-7.json');
    expect([...cache]).toEqual(exports);
    expect(signIn.signOut).toHaveBeenCalledOnce();
  });

  it('deletes the order of the tabs too, and leaves it out of an export (B1.3)', async () => {
    disk.set('list-order-7.json', JSON.stringify({ version: 1, orders: { COMPLETED: 'score' } }));
    const service = await setup();
    const view = TestBed.inject(ListViewService);
    expect(view.orders()).toEqual({ COMPLETED: 'score' });
    expect(Object.keys(exported(service).files)).toEqual(['deferrals', 'content-marks', 'rule-settings', 'feedback']);
    await service.deleteAll();
    expect(disk.has('list-order-7.json')).toBe(false);
    account.set(7);
    TestBed.tick();
    await settle();
    expect(view.orders()).toEqual({});
  });

  it('shows and saves nothing old when the same account signs in again', async () => {
    const service = await setup();
    const deferrals = TestBed.inject(DeferralService);
    expect(deferrals.deferrals()?.length).toBe(1);
    await service.deleteAll();
    account.set(7);
    TestBed.tick();
    await settle();
    expect(deferrals.deferrals()).toEqual([]);
    await deferrals.put({ mediaId: 5, notBefore: new Date(Date.UTC(2027, 0, 1)), order: [], skip: [] });
    expect(
      JSON.parse(disk.get('deferrals-7.json') as string).deferrals.map((d: { mediaId: number }) => d.mediaId),
    ).toEqual([5]);
  });

  it('waits for a write on its way, so it cannot come back after the deletion', async () => {
    const service = await setup();
    const write = fs.writeFile.getMockImplementation()!;
    let finish!: () => void;
    fs.writeFile.mockImplementationOnce(async (options) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return write(options);
    });
    const saving = TestBed.inject(DeferralService).remove([2]);
    const deleting = service.deleteAll();
    await settle();
    finish();
    await Promise.all([saving, deleting]);
    expect([...disk.keys()].some((name) => name.startsWith('deferrals-'))).toBe(false);
  });

  it('stays signed in, shows what is left and says so when a file cannot be deleted', async () => {
    const service = await setup();
    const remove = fs.deleteFile.getMockImplementation()!;
    fs.deleteFile.mockImplementation(async (options) => {
      if (options.path === 'deferrals-7.json') throw new Error('locked');
      return remove(options);
    });
    await expect(service.deleteAll()).rejects.toThrow(/still signed in/);
    expect(signIn.signOut).not.toHaveBeenCalled();
    expect(
      TestBed.inject(DeferralService)
        .deferrals()
        ?.map((d) => d.mediaId),
    ).toEqual([2]);
    // A second try finishes.
    fs.deleteFile.mockImplementation(remove);
    await service.deleteAll();
    expect(signIn.signOut).toHaveBeenCalledOnce();
  });

  it('never says it is done when the saved list or the sign-in is still there', async () => {
    const service = await setup();
    signIn.deleteSaved.mockRejectedValueOnce(new Error('locked'));
    await expect(service.deleteAll()).rejects.toThrow(/saved list could not be deleted/);
    signIn.signOut.mockImplementation(async () => signIn.message.set('Sign-out did not fully finish on this device.'));
    await expect(service.deleteAll()).rejects.toThrow(/Sign-out did not fully finish/);
  });
});
