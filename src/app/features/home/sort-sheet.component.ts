import { ChangeDetectionStrategy, Component, computed, inject, Input, signal } from '@angular/core';
import { ModalController } from '@ionic/angular';

import type { ListStatus } from '../../core/list/anilist-list';
import {
  filterChoices,
  formatLabel,
  isFiltering,
  matchesFilter,
  NO_FILTER,
  SORT_CHOICES,
  type SortOrder,
} from '../../core/list/list-order';
import { ListViewService } from '../../core/list/list-view.service';
import { ListService } from '../../core/list/list.service';
import { STATUS_CHOICES } from '../../core/list/status-choices';
import { ScreenTitleDirective } from '../../shared/screen-title.directive';

/** The order and the filters of one tab (B1.3). Each tap counts at once, on the list behind the sheet too. */
@Component({
  selector: 'app-sort-sheet',
  templateUrl: 'sort-sheet.component.html',
  styleUrls: ['sort-sheet.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ScreenTitleDirective],
})
export class SortSheetComponent {
  /** Set by the modal's componentProps, once: the tab does not change behind the sheet. */
  @Input() tab: ListStatus = 'CURRENT';
  /** The list keeps showing this card whatever the filter, so it counts in "Show 3 anime". */
  @Input() openCard: number | null = null;
  private readonly view = inject(ListViewService);
  private readonly list = inject(ListService);
  private readonly modals = inject(ModalController);

  protected readonly sorts = SORT_CHOICES;
  protected readonly formatLabel = formatLabel;
  protected readonly tabLabel = computed(() => STATUS_CHOICES.find((choice) => choice.value === this.tab)?.label);
  protected readonly order = computed(() => this.view.orders()?.[this.tab] ?? 'title');
  protected readonly filter = computed(() => this.view.filterOf(this.tab));
  protected readonly filtering = computed(() => isFiltering(this.filter()));
  private readonly entries = computed(() => (this.list.entries() ?? []).filter((entry) => entry.status === this.tab));
  protected readonly choices = computed(() => filterChoices(this.entries(), this.filter()));
  protected readonly doneLabel = computed(() =>
    this.filtering()
      ? `Show ${this.entries().filter((e) => e.id === this.openCard || matchesFilter(e, this.filter())).length} anime`
      : 'Done',
  );
  protected readonly problem = signal(false);

  protected async sort(order: SortOrder): Promise<void> {
    this.problem.set(false);
    try {
      await this.view.setOrder(this.tab, order);
    } catch {
      this.problem.set(true);
    }
  }

  protected toggleFormat(format: string): void {
    const { formats } = this.filter();
    this.view.setFilter(this.tab, {
      formats: formats.includes(format) ? formats.filter((on) => on !== format) : [...formats, format],
    });
  }

  protected toggleAiring(): void {
    this.view.setFilter(this.tab, { airing: !this.filter().airing });
  }

  protected chooseGenre(genre: string): void {
    this.view.setFilter(this.tab, { genre: genre || null });
  }

  protected clear(): void {
    this.view.setFilter(this.tab, NO_FILTER);
  }

  protected done(): void {
    void this.modals.dismiss();
  }
}
