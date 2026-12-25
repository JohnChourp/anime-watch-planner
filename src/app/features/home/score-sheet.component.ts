import { ChangeDetectionStrategy, Component, inject, Input } from '@angular/core';
import { ModalController } from '@ionic/angular';

import { ScreenTitleDirective } from '../../shared/screen-title.directive';

import { ScorePickerComponent } from './score-picker.component';

/** "Your score?" after a title is marked Completed (B1.1): one tap on a score, or Skip. */
@Component({
  selector: 'app-score-sheet',
  templateUrl: 'score-sheet.component.html',
  styleUrls: ['score-sheet.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ScorePickerComponent, ScreenTitleDirective],
})
export class ScoreSheetComponent {
  /** Set by the modal's componentProps. */
  @Input() title = '';
  private readonly modals = inject(ModalController);

  protected pick(score: number): void {
    void this.modals.dismiss(score, 'score');
  }

  protected skip(): void {
    void this.modals.dismiss(null, 'cancel');
  }
}
