import { TestBed } from '@angular/core/testing';
import { Haptics } from '@capacitor/haptics';

import { HapticsService } from './haptics.service';

vi.mock('@capacitor/haptics', () => ({
  Haptics: { impact: vi.fn(async () => undefined), notification: vi.fn(async () => undefined) },
  ImpactStyle: { Light: 'LIGHT' },
  NotificationType: { Success: 'SUCCESS' },
}));

describe('HapticsService (B1.5)', () => {
  it('has a small vibration for a +1 and a stronger one for Completed', () => {
    const haptics = TestBed.inject(HapticsService);
    haptics.tap();
    expect(Haptics.impact).toHaveBeenCalledExactlyOnceWith({ style: 'LIGHT' });
    expect(Haptics.notification).not.toHaveBeenCalled();
    haptics.completed();
    expect(Haptics.notification).toHaveBeenCalledExactlyOnceWith({ type: 'SUCCESS' });
  });

  it('stays silent on a device that cannot vibrate', async () => {
    vi.mocked(Haptics.impact).mockRejectedValueOnce(new Error('Browser does not support the vibrate API'));
    vi.mocked(Haptics.notification).mockRejectedValueOnce(new Error('Browser does not support the vibrate API'));
    const haptics = TestBed.inject(HapticsService);
    haptics.tap();
    haptics.completed();
    // An unhandled rejection would fail the run.
    await new Promise((resolve) => setTimeout(resolve));
  });
});
