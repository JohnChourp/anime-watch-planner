import { Injectable } from '@angular/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

/** From the start of one knock to the next, in ms: each takes 60 on Android. */
const BETWEEN_KNOCKS_MS = 130;

/** The two vibrations of the app (B1.5, decision Γ1). A device or browser that cannot vibrate stays silent. */
@Injectable({ providedIn: 'root' })
export class HapticsService {
  /** Small: the app took a +1. It does not say that AniList has saved it. */
  tap(): void {
    this.knock(ImpactStyle.Light);
  }

  /**
   * Stronger: AniList saved "Completed" after the last episode. Two knocks, not the plugin's own "success": Android does
   * not take that one for touch feedback, and plays it also when touch vibration is turned off (seen on Android 15).
   */
  completed(): void {
    this.knock(ImpactStyle.Heavy);
    setTimeout(() => this.knock(ImpactStyle.Heavy), BETWEEN_KNOCKS_MS);
  }

  private knock(style: ImpactStyle): void {
    void Haptics.impact({ style }).catch(() => undefined);
  }
}
