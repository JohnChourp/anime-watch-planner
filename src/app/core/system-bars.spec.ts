import { SystemBarsStyle } from '@capacitor/core';

import { followSystemTheme } from './system-bars';

describe('followSystemTheme', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The phone's theme, and a way to change it. */
  function phone() {
    const theme = new EventTarget();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => theme),
    );
    return { change: () => theme.dispatchEvent(new Event('change')) };
  }

  it('asks for the colours of the bars again each time the theme changes on Android', () => {
    const { change } = phone();
    const bars = { setStyle: vi.fn(async () => undefined) };
    followSystemTheme(bars, 'android');
    expect(bars.setStyle).not.toHaveBeenCalled();
    change();
    change();
    expect(bars.setStyle.mock.calls).toEqual([
      [{ style: SystemBarsStyle.Default }],
      [{ style: SystemBarsStyle.Default }],
    ]);
  });

  it('leaves the bars alone on iOS, which changes them by itself', () => {
    const { change } = phone();
    const bars = { setStyle: vi.fn(async () => undefined) };
    followSystemTheme(bars, 'ios');
    change();
    expect(bars.setStyle).not.toHaveBeenCalled();
  });
});
