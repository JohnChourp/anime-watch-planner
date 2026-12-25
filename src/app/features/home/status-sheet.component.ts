import { ChangeDetectionStrategy, Component, computed, inject, Input } from '@angular/core';
import { ModalController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import type { ListStatus } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { STATUS_CHOICES } from '../../core/list/status-choices';
import { ScreenTitleDirective } from '../../shared/screen-title.directive';

/** The six statuses after a swipe to the left (B1.5): one tap chooses, and Cancel or a swipe down changes nothing. */
@Component({
  selector: 'app-status-sheet',
  templateUrl: 'status-sheet.component.html',
  // The same sheet as Sort & filter.
  styleUrls: ['sort-sheet.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ScreenTitleDirective],
})
export class StatusSheetComponent {
  /** Set by the modal's componentProps. */
  @Input() id = 0;
  @Input() title = '';
  protected readonly auth = inject(AuthService);
  private readonly list = inject(ListService);
  private readonly modals = inject(ModalController);

  protected readonly statuses = STATUS_CHOICES;
  /** The status on its way, or the one AniList confirmed. */
  protected readonly shown = computed(
    () =>
      this.list.statusEdits().get(this.id)?.pending ?? this.list.entries()?.find(({ id }) => id === this.id)?.status,
  );

  protected choose(status: ListStatus): void {
    void this.modals.dismiss(status, 'status');
  }

  protected cancel(): void {
    void this.modals.dismiss(null, 'cancel');
  }
}
