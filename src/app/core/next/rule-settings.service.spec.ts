import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Filesystem } from '@capacitor/filesystem';

import { ListService } from '../list/list.service';

import { DEFAULT_RULE_SETTINGS } from './rule-settings';
import { RuleSettingsService, SETTINGS_VERSION, differsFromDefaults, parseSettings } from './rule-settings.service';

vi.mock('@capacitor/filesystem', () => ({
  Directory: { LibraryNoCloud: 'LIBRARY_NO_CLOUD' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { readdir: vi.fn(), readFile: vi.fn(), writeFile: vi.fn(), rename: vi.fn() },
}));

const fs = vi.mocked(Filesystem);
const settle = () => new Promise((resolve) => setTimeout(resolve));
const saved = (settings: object) => JSON.stringify({ version: SETTINGS_VERSION, settings });

function setup(userId: number | null) {
  TestBed.configureTestingModule({});
  TestBed.overrideProvider(ListService, { useValue: { userId: signal(userId) } });
  const service = TestBed.inject(RuleSettingsService);
  TestBed.tick();
  return service;
}

describe('RuleSettingsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fs.writeFile.mockResolvedValue({ uri: '' });
    fs.rename.mockResolvedValue();
  });

  it("gives the operator's defaults without a file, then saves a change and puts the defaults back", async () => {
    fs.readdir.mockResolvedValue({ files: [] });
    const service = setup(7);
    expect(service.settings()).toBeNull();
    await settle();
    expect(service.settings()).toEqual(DEFAULT_RULE_SETTINGS);
    expect(service.custom()).toBe(false);

    await service.update({ sequelGapMonths: 12 });
    expect(service.settings()?.sequelGapMonths).toBe(12);
    expect(service.custom()).toBe(true);
    expect(fs.writeFile.mock.calls[0][0].path).toBe('rule-settings-7.json.tmp');
    expect(JSON.parse(String(fs.writeFile.mock.calls[0][0].data))).toEqual({
      version: SETTINGS_VERSION,
      settings: { ...DEFAULT_RULE_SETTINGS, sequelGapMonths: 12 },
    });

    await service.reset();
    expect(service.settings()).toEqual(DEFAULT_RULE_SETTINGS);
    expect(service.custom()).toBe(false);
  });

  it("reads the account's saved settings", async () => {
    fs.readdir.mockResolvedValue({ files: [{ name: 'rule-settings-7.json' } as never] });
    fs.readFile.mockResolvedValue({ data: saved({ ...DEFAULT_RULE_SETTINGS, skipRecaps: false }) });
    const service = setup(7);
    await settle();
    expect(service.settings()?.skipRecaps).toBe(false);
  });

  it('never writes over a file it could not read', async () => {
    fs.readdir.mockRejectedValueOnce(new Error('I/O error'));
    const service = setup(7);
    await settle();
    expect(service.readFailed()).toBe(true);
    expect(service.settings()).toEqual(DEFAULT_RULE_SETTINGS);
    await expect(service.update({ moodMonths: 1 })).rejects.toThrow('could not be read');
    expect(fs.writeFile).not.toHaveBeenCalled();
  });
});

describe('parseSettings', () => {
  it('keeps the values the page offers and puts the default in place of the rest', () => {
    const text = saved({
      sequelGapMonths: 7,
      lowScoreThreshold: 6,
      moodMonths: '2',
      averageScoreWeight: 'high',
      wholeFranchise: false,
    });
    expect(parseSettings(text)).toEqual({ ...DEFAULT_RULE_SETTINGS, lowScoreThreshold: 6, wholeFranchise: false });
  });

  it('throws on another version or shape, so the file is kept aside', () => {
    expect(() => parseSettings(JSON.stringify({ version: 99, settings: {} }))).toThrow();
    expect(() => parseSettings(JSON.stringify({ version: SETTINGS_VERSION }))).toThrow();
    expect(() => parseSettings('{')).toThrow();
  });

  it('says when a value differs from the defaults', () => {
    expect(differsFromDefaults(DEFAULT_RULE_SETTINGS)).toBe(false);
    expect(differsFromDefaults({ ...DEFAULT_RULE_SETTINGS, averageScoreWeight: 'off' })).toBe(true);
  });
});
