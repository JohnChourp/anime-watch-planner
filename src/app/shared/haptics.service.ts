import { Injectable } from '@angular/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

/** The two vibrations of the app (B1.5, decision Γ1). A device or browser that cannot vibrate stays silent. */
@Injectable({ providedIn: 'root' })
export class HapticsService {
  /** Small: the app took a +1. It does not say that AniList has saved it. */
  tap(): void {
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
  }

  /** Stronger: AniList saved "Completed" after the last episode. */
  completed(): void {
    void Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
  }
}
