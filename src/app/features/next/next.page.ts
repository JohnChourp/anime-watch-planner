import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IonBackButton, IonButtons, IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/angular';

import type { ListEntry } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { buildNextView, dayLabel, lengthLabel, MOOD_LABELS, titleLabels } from '../../core/next/next-view';
import { recommend, type PlanPiece, type Suggestion } from '../../core/next/recommend';
import { DEFAULT_RULE_SETTINGS } from '../../core/next/rule-settings';

const KIND_LABELS: Record<Suggestion['kind'], string> = {
  new: 'New',
  continue: 'Continue',
  rewatch: 'Rewatch + new',
};

/**
 * "What next" (task 5.5, with the Waiting, Coming and Cleanup lists of 5.2): the rules of the old suggestion prompt,
 * run on the device over the user's own list. Opened from Home until the G5 comparison passes (decided 2026-12-05).
 */
@Component({
  selector: 'app-next',
  templateUrl: 'next.page.html',
  styleUrls: ['next.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonContent],
})
export class NextPage {
  protected readonly list = inject(ListService);
  /** Today's real date (IN-4), taken again each time the page opens, so a date that passed unlocks its item. */
  private readonly today = signal(new Date());
  /** The configurable rules use the operator's defaults until the settings page (5.6). */
  protected readonly view = computed(() => {
    const entries = this.list.entries();
    return entries ? buildNextView(recommend(entries, this.today(), DEFAULT_RULE_SETTINGS)) : null;
  });
  private readonly labels = computed(() => {
    const view = this.view();
    if (!view) return new Map<number, string>();
    return titleLabels([
      ...(view.main ? [view.main.entry] : []),
      ...view.alternatives.map((alt) => alt.suggestion.entry),
      ...view.waiting.map((item) => item.entry),
      ...view.coming.map((item) => item.entry),
      ...view.airing,
      ...view.cleanup,
    ]);
  });
  protected readonly moodLabels = MOOD_LABELS;
  protected readonly kindLabels = KIND_LABELS;
  protected readonly dayLabel = dayLabel;
  protected readonly lengthLabel = lengthLabel;

  ionViewWillEnter(): void {
    this.today.set(new Date());
  }

  protected title(entry: ListEntry): string {
    return this.labels().get(entry.media.id) ?? `Anime #${entry.media.id}`;
  }

  protected pieceTitle(piece: PlanPiece): string {
    return piece.title.english || piece.title.romaji || `Anime #${piece.mediaId}`;
  }
}
