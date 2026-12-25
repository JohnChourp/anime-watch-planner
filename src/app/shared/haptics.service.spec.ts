import { TestBed } from '@angular/core/testing';
import { Haptics } from '@capacitor/haptics';

import { HapticsService } from './haptics.service';

vi.mock('@capacitor/haptics', () => ({
  Haptics: { impact: vi.fn(async () => undefined) },
  ImpactStyle: { Light: 'LIGHT', Heavy: 'HEAVY' },
}));

describe('HapticsService (B1.5)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(Haptics.impact).mockReset();
  });

  it('has one small knock for a +1 and two strong ones for Completed', () => {
    vi.mocked(Haptics.impact).mockResolvedValue(undefined);
    const haptics = TestBed.inject(HapticsService);
    haptics.tap();
    vi.runAllTimers();
    expect(vi.mocked(Haptics.impact).mock.calls).toEqual([[{ style: 'LIGHT' }]]);
    vi.mocked(Haptics.impact).mockClear();
    haptics.completed();
    expect(vi.mocked(Haptics.impact).mock.calls).toEqual([[{ style: 'HEAVY' }]]);
    vi.runAllTimers();
    expect(vi.mocked(Haptics.impact).mock.calls).toEqual([[{ style: 'HEAVY' }], [{ style: 'HEAVY' }]]);
  });

  it('stays silent on a device that cannot vibrate', async () => {
    vi.mocked(Haptics.impact).mockRejectedValue(new Error('Browser does not support the vibrate API'));
    const haptics = TestBed.inject(HapticsService);
    haptics.tap();
    haptics.completed();
    // An unhandled rejection would fail the run.
    await vi.runAllTimersAsync();
    expect(Haptics.impact).toHaveBeenCalledTimes(3);
  });
});
