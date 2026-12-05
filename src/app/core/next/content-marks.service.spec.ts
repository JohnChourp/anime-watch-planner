import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Filesystem } from '@capacitor/filesystem';

import { ListService } from '../list/list.service';

import { ContentMarksService, MARKS_VERSION, parseMarks } from './content-marks.service';

vi.mock('@capacitor/filesystem', () => ({
  Directory: { LibraryNoCloud: 'LIBRARY_NO_CLOUD' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { readdir: vi.fn(), readFile: vi.fn(), writeFile: vi.fn(), rename: vi.fn() },
}));

const fs = vi.mocked(Filesystem);
const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(userId: number | null) {
  TestBed.configureTestingModule({});
  TestBed.overrideProvider(ListService, { useValue: { userId: signal(userId) } });
  const service = TestBed.inject(ContentMarksService);
  TestBed.tick();
  return service;
}

describe('ContentMarksService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fs.writeFile.mockResolvedValue({ uri: '' });
    fs.rename.mockResolvedValue();
  });

  it("reads the account's marks, then saves a mark and gives one back to AniList", async () => {
    fs.readdir.mockResolvedValue({ files: [{ name: 'content-marks-7.json' } as never] });
    fs.readFile.mockResolvedValue({
      data: JSON.stringify({ version: MARKS_VERSION, marks: [{ mediaId: 5, mark: 'filler' }] }),
    });
    const service = setup(7);
    expect(service.marks()).toBeNull();
    await settle();
    expect(fs.readFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'content-marks-7.json' }));
    expect([...(service.marks() ?? [])]).toEqual([[5, 'filler']]);

    await service.set(6, 'main');
    await service.set(5, null);
    expect([...(service.marks() ?? [])]).toEqual([[6, 'main']]);
    expect(fs.writeFile.mock.calls[1][0].path).toBe('content-marks-7.json.tmp');
    expect(JSON.parse(String(fs.writeFile.mock.calls[1][0].data))).toEqual({
      version: MARKS_VERSION,
      marks: [{ mediaId: 6, mark: 'main' }],
    });
  });

  it('never writes over a file it could not read', async () => {
    fs.readdir.mockRejectedValueOnce(new Error('I/O error'));
    const service = setup(7);
    await settle();
    expect(service.readFailed()).toBe(true);
    await expect(service.set(6, 'main')).rejects.toThrow('could not be read');
    expect(fs.writeFile).not.toHaveBeenCalled();
  });
});

describe('parseMarks', () => {
  it('keeps well-formed marks and leaves out the rest', () => {
    const text = JSON.stringify({
      version: MARKS_VERSION,
      marks: [{ mediaId: 1, mark: 'recap' }, { mediaId: 2, mark: 'uncertain' }, { mediaId: 'x', mark: 'main' }, null],
    });
    expect([...parseMarks(text)]).toEqual([[1, 'recap']]);
  });

  it('throws on another version or shape, so the file is kept aside', () => {
    expect(() => parseMarks(JSON.stringify({ version: 99, marks: [] }))).toThrow();
    expect(() => parseMarks('{')).toThrow();
  });
});
