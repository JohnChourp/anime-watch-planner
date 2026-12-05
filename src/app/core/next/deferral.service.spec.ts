import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Filesystem } from '@capacitor/filesystem';

import { ListService } from '../list/list.service';

import { DEFERRALS_VERSION, DeferralService, fromDay, parse } from './deferral.service';

vi.mock('@capacitor/filesystem', () => ({
  Directory: { LibraryNoCloud: 'LIBRARY_NO_CLOUD' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { readdir: vi.fn(), readFile: vi.fn(), writeFile: vi.fn(), rename: vi.fn() },
}));

const fs = vi.mocked(Filesystem);
const jjk = { mediaId: 172463, notBefore: '2027-11-01', order: [113415, 131573, 145064, 172463], skip: [] };
const savedFile = (deferrals: object[]) => ({ data: JSON.stringify({ version: DEFERRALS_VERSION, deferrals }) });
const hasFile = (...names: string[]) =>
  fs.readdir.mockResolvedValue({ files: names.map((name) => ({ name }) as never) });

function setup(userId: number | null) {
  const user = signal(userId);
  TestBed.configureTestingModule({});
  TestBed.overrideProvider(ListService, { useValue: { userId: user } });
  const service = TestBed.inject(DeferralService);
  TestBed.tick();
  return { service, user };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('DeferralService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fs.writeFile.mockResolvedValue({ uri: '' });
    fs.rename.mockResolvedValue();
  });

  it("reads the shown account's file, and is null until then", async () => {
    hasFile('deferrals-7.json');
    fs.readFile.mockResolvedValue(savedFile([jjk]));
    const { service } = setup(7);
    expect(service.deferrals()).toBeNull();
    await settle();
    expect(fs.readFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'deferrals-7.json' }));
    expect(service.deferrals()).toEqual([{ ...jjk, notBefore: new Date(Date.UTC(2027, 10, 1)) }]);
    expect(service.readFailed()).toBe(false);
  });

  it('has none with no list, and none when there is no file yet', async () => {
    expect(setup(null).service.deferrals()).toEqual([]);
    TestBed.resetTestingModule();
    hasFile('anilist-list.json');
    const { service } = setup(7);
    await settle();
    expect(fs.readFile).not.toHaveBeenCalled();
    expect(service.deferrals()).toEqual([]);
  });

  it("saves through a temporary file and replaces the franchise's earlier deferral", async () => {
    hasFile('deferrals-7.json');
    fs.readFile.mockResolvedValue(savedFile([jjk]));
    const { service } = setup(7);
    await settle();
    const next = { mediaId: 113415, notBefore: new Date(Date.UTC(2028, 0, 1)), order: [], skip: [204066] };
    await service.put(next, [172463]);
    expect(service.deferrals()).toEqual([next]);
    const written = JSON.parse(String(fs.writeFile.mock.calls[0][0].data));
    expect(written).toEqual({
      version: DEFERRALS_VERSION,
      deferrals: [{ mediaId: 113415, notBefore: '2028-01-01', order: [], skip: [204066] }],
    });
    expect(fs.writeFile.mock.calls[0][0].path).toBe('deferrals-7.json.tmp');
    expect(fs.rename).toHaveBeenCalledWith(expect.objectContaining({ to: 'deferrals-7.json' }));

    await service.remove([113415]);
    expect(service.deferrals()).toEqual([]);
  });

  it('keeps the old deferrals when the file cannot be written', async () => {
    hasFile('deferrals-7.json');
    fs.readFile.mockResolvedValue(savedFile([jjk]));
    const { service } = setup(7);
    await settle();
    fs.writeFile.mockRejectedValueOnce(new Error('Disk full'));
    await expect(service.remove([172463])).rejects.toThrow('Disk full');
    expect(service.deferrals()?.length).toBe(1);
    // A failed write does not block the next one.
    await service.remove([172463]);
    expect(service.deferrals()).toEqual([]);
  });

  it('never writes over a file it could not read, and reads it again on retry (review of #18)', async () => {
    fs.readdir.mockRejectedValueOnce(new Error('I/O error'));
    const { service } = setup(7);
    await settle();
    expect(service.deferrals()).toEqual([]);
    expect(service.readFailed()).toBe(true);
    const next = { mediaId: 1, notBefore: new Date(Date.UTC(2028, 0, 1)) };
    await expect(service.put(next)).rejects.toThrow('could not be read');
    expect(fs.writeFile).not.toHaveBeenCalled();

    hasFile('deferrals-7.json');
    fs.readFile.mockResolvedValue(savedFile([jjk]));
    service.retry();
    await settle();
    expect(service.readFailed()).toBe(false);
    expect(service.deferrals()?.map((d) => d.mediaId)).toEqual([172463]);
  });

  it('keeps a damaged file aside under another name, so a new deferral never overwrites it', async () => {
    hasFile('deferrals-7.json');
    fs.readFile.mockResolvedValue({ data: '{"version":1,"deferr' });
    const { service } = setup(7);
    await settle();
    expect(fs.rename).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'deferrals-7.json',
        to: expect.stringMatching(/^deferrals-7\.damaged-\d+\.json$/),
      }),
    );
    expect(service.deferrals()).toEqual([]);
    expect(service.readFailed()).toBe(false);
  });

  it('runs two saves one after the other, so neither loses the other (review of #18)', async () => {
    hasFile();
    const { service } = setup(7);
    await settle();
    const a = { mediaId: 1, notBefore: new Date(Date.UTC(2028, 0, 1)) };
    const b = { mediaId: 2, notBefore: new Date(Date.UTC(2028, 0, 1)) };
    await Promise.all([service.put(a), service.put(b)]);
    expect(service.deferrals()?.map((d) => d.mediaId)).toEqual([1, 2]);
    const last = JSON.parse(String(fs.writeFile.mock.calls[1][0].data));
    expect(last.deferrals.map((d: { mediaId: number }) => d.mediaId)).toEqual([1, 2]);
  });

  it("reads the other account's file after a switch", async () => {
    hasFile('deferrals-7.json');
    fs.readFile.mockResolvedValue(savedFile([jjk]));
    const { service, user } = setup(7);
    await settle();
    user.set(8);
    TestBed.tick();
    expect(service.deferrals()).toBeNull();
    await settle();
    expect(service.deferrals()).toEqual([]);
  });
});

describe('parse', () => {
  it('leaves out a damaged deferral and keeps the rest', () => {
    const text = JSON.stringify({
      version: DEFERRALS_VERSION,
      deferrals: [jjk, { ...jjk, mediaId: 'x' }, { ...jjk, notBefore: '2027-02-30' }, { ...jjk, skip: ['a'] }, null],
    });
    expect(parse(text).map((d) => d.mediaId)).toEqual([172463]);
  });

  it('throws on a file of another version or shape, so it is kept aside', () => {
    expect(() => parse(JSON.stringify({ version: 99, deferrals: [jjk] }))).toThrow();
    expect(() => parse(JSON.stringify({ version: DEFERRALS_VERSION }))).toThrow();
    expect(() => parse('not json')).toThrow();
  });

  it('reads a day as 00:00 UTC and refuses a day that does not exist', () => {
    expect(fromDay('2027-11-01')).toEqual(new Date(Date.UTC(2027, 10, 1)));
    expect(fromDay('2027-13-01')).toBeNull();
    expect(fromDay('1 Nov 2027')).toBeNull();
  });
});
