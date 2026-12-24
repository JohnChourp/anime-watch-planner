import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

/**
 * Keeps the buttons of Android's bottom bar readable when the phone changes theme while the app is open (B7.1).
 * Capacitor works out their colour at the start and then repeats it, so they stayed white on the light theme. Asking
 * again for the default makes it work the colour out for the new theme.
 */
export function followSystemTheme(
  bars: Pick<typeof SystemBars, 'setStyle'> = SystemBars,
  platform = Capacitor.getPlatform(),
): void {
  if (platform !== 'android') return;
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    void bars.setStyle({ style: SystemBarsStyle.Default });
  });
}
