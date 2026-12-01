import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { AlertController, IonSpinner } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import type { ListEntry } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { STATUS_CHOICES } from '../../core/list/status-choices';

/**
 * One anime of the list (task 4.2): cover, title, episodes and +1. Open, it also shows -1 and the six statuses.
 * Its own component so the list screen and later pages share one card and one style budget.
 */
@Component({
  selector: 'app-anime-card',
  templateUrl: 'anime-card.component.html',
  styleUrls: ['anime-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'card' },
  imports: [IonSpinner],
})
export class AnimeCardComponent {
  readonly entry = input.required<ListEntry>();
  readonly title = input.required<string>();
  /** "#2 of 7 · Recap": its place in the franchise watch order (task 4.3). Empty for a franchise of one. */
  readonly order = input('');
  readonly open = input(false);
  readonly toggled = output();

  protected readonly list = inject(ListService);
  protected readonly auth = inject(AuthService);
  private readonly alerts = inject(AlertController);
  protected readonly statuses = STATUS_CHOICES;
  protected readonly progress = computed(() => this.list.shownProgress(this.entry()));
  protected readonly progressLabel = computed(() => `${this.progress()} / ${this.entry().media.episodes ?? '?'}`);

  protected canStep(progress: number): boolean {
    const episodes = this.entry().media.episodes;
    return progress >= 0 && (episodes == null || progress <= episodes);
  }

  /**
   * +1 episode. Once AniList confirms the last one, ask before marking the title Completed (decision Γ1); "Not now"
   * keeps its status. A rewatch is not asked: finishing it also needs the rewatch count, which this screen does not
   * change yet.
   */
  protected async plusOne(): Promise<void> {
    const entry = this.entry();
    const progress = this.progress() + 1;
    if (!this.canStep(progress)) return;
    const saved = await this.list.changeProgress(entry.id, progress);
    const latest = this.list.entries()?.find((item) => item.id === entry.id);
    if (
      !saved ||
      !latest ||
      latest.progress !== latest.media.episodes ||
      latest.status === 'COMPLETED' ||
      latest.status === 'REPEATING'
    ) {
      return;
    }
    const alert = await this.alerts.create({
      header: 'Mark as Completed?',
      message: `You watched the last episode of ${this.title()}.`,
      buttons: [
        { text: 'Not now', role: 'cancel' },
        { text: 'Completed', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role === 'confirm') await this.list.changeStatus(latest.id, 'COMPLETED');
  }
}
