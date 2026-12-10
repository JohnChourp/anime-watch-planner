import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

/** The scores a user can give (B1.1, decision 2Α): whole numbers 1–10, whatever scale the AniList account shows. */
const SCORES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** Ten buttons for a score, one tap each. A title that has a score can also have it taken away. */
@Component({
  selector: 'app-score-picker',
  templateUrl: 'score-picker.component.html',
  styleUrls: ['score-picker.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScorePickerComponent {
  /** 0–10; 0 is "no score". A score given on AniList may have a decimal, such as 8.5. */
  readonly score = input(0);
  readonly disabled = input(false);
  /** The score chosen, or 0 to take it away. */
  readonly picked = output<number>();

  protected readonly scores = SCORES;
  protected readonly legend = computed(() => (this.score() ? `Score: ${this.score()}` : 'Score'));
}
