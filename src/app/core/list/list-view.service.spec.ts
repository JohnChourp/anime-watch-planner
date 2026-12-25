import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Filesystem } from '@capacitor/filesystem';

import { FILTERS_LAST_MS, LIST_ORDER_VERSION, ListViewService, parseOrders } from './list-view.service';
import { ListService } from './list.service';

vi.mock('@capacitor/filesystem', () => ({
  Directory: { LibraryNoCloud: 'LIBRARY_NO_CLOUD' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { readdir: vi.fn(), readFile: vi.fn(), writeFile: vi.fn(), rename: vi.fn() },
}));

const fs = vi.mocked(Filesystem);
const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup() {
  const userId = signal<number | null>(7);
  TestBed.configureTestingModule({});
  TestBed.overrideProvider(ListService, { useValue: { userId } });
  const service = TestBed.inject(ListViewService);
  TestBed.tick();
  return { service, userId };
}

describe('ListViewService (B1.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fs.readdir.mockResolvedValue({ files: [] });
    fs.writeFile.mockResolvedValue({ uri: '' });
    fs.rename.mockResolvedValue();
  });

  it('saves the order of each tab, one file per account', async () => {
    const { service } = setup();
    expect(service.orders()).toBeNull(); // Not read yet.
    await settle();
    expect(service.orders()).toEqual({});
    await service.setOrder('COMPLETED', 'score');
    await service.setOrder('PLANNING', 'aired');
    expect(service.orders()).toEqual({ COMPLETED: 'score', PLANNING: 'aired' });
    const last = fs.writeFile.mock.lastCall![0];
    expect(last.path).toBe('list-order-7.json.tmp');
    expect(parseOrders(String(last.data))).toEqual({ COMPLETED: 'score', PLANNING: 'aired' });
  });

  it('reads the saved orders, without those it does not know, and refuses another file', async () => {
    const text = (value: object) => JSON.stringify({ version: LIST_ORDER_VERSION, ...value });
    fs.readdir.mockResolvedValue({ files: [{ name: 'list-order-7.json' } as never] });
    fs.readFile.mockResolvedValue({ data: text({ orders: { CURRENT: 'changed', PAUSED: 'random', NEW: 'score' } }) });
    const { service } = setup();
    await settle();
    expect(service.orders()).toEqual({ CURRENT: 'changed' });
    for (const other of ['null', '{}', text({}), JSON.stringify({ version: 99, orders: {} })]) {
      expect(() => parseOrders(other)).toThrow();
    }
  });

  it('keeps the filters of each tab in memory only, and drops them with the account', async () => {
    const { service, userId } = setup();
    await settle();
    service.setFilter('CURRENT', { airing: true });
    service.setFilter('CURRENT', { genre: 'Drama' });
    expect(service.filterOf('CURRENT')).toEqual({ formats: [], airing: true, genre: 'Drama' });
    expect(service.filterOf('PLANNING')).toEqual({ formats: [], airing: false, genre: null });
    expect(fs.writeFile).not.toHaveBeenCalled();
    userId.set(null);
    expect(service.filterOf('CURRENT').airing).toBe(false);
  });

  it('clears the filters after more than an hour away, and counts each return', () => {
    const { service } = setup();
    service.setFilter('CURRENT', { airing: true });
    service.leave(1000);
    service.leave(5000); // A second "pause" does not make the time away shorter.
    service.comeBack(1000 + FILTERS_LAST_MS);
    expect(service.filterOf('CURRENT').airing).toBe(true);
    service.leave(1000);
    service.comeBack(1001 + FILTERS_LAST_MS);
    expect(service.filterOf('CURRENT').airing).toBe(false);
    expect(service.returns()).toBe(2);
  });
});
