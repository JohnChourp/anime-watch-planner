import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  AlertController,
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
  IonTitle,
  IonToggle,
  IonToolbar,
} from '@ionic/angular';

import { ListService } from '../../core/list/list.service';
import { DEFAULT_RULE_SETTINGS, type RuleSettings } from '../../core/next/rule-settings';
import {
  AVERAGE_WEIGHT_CHOICES,
  LOW_SCORE_CHOICES,
  MOOD_MONTH_CHOICES,
  RuleSettingsService,
  SEQUEL_GAP_CHOICES,
} from '../../core/next/rule-settings.service';

type Switch = 'backlogIsPlanning' | 'wholeFranchise' | 'skipRecaps' | 'waitForReleasing';
type NumberKey = 'sequelGapMonths' | 'lowScoreThreshold' | 'moodMonths';

const NUMBER_CHOICES: Record<NumberKey, readonly number[]> = {
  sequelGapMonths: SEQUEL_GAP_CHOICES,
  lowScoreThreshold: LOW_SCORE_CHOICES,
  moodMonths: MOOD_MONTH_CHOICES,
};

/**
 * The Rules page (task 5.6): the configurable rules of RECOMMENDATION-RULES.md, in plain words, each with the
 * operator's default under it. A change is saved at once (decision Γ); the fixed rules are not here.
 */
@Component({
  selector: 'app-settings',
  templateUrl: 'settings.page.html',
  styleUrls: ['settings.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonButton,
    IonTitle,
    IonContent,
    IonList,
    IonListHeader,
    IonItem,
    IonLabel,
    IonNote,
    IonToggle,
    IonSelect,
    IonSelectOption,
    IonSegment,
    IonSegmentButton,
  ],
})
export class SettingsPage {
  protected readonly list = inject(ListService);
  protected readonly rules = inject(RuleSettingsService);
  private readonly alerts = inject(AlertController);
  protected readonly message = signal<string | null>(null);
  protected readonly defaults = DEFAULT_RULE_SETTINGS;
  protected readonly gapChoices = SEQUEL_GAP_CHOICES;
  protected readonly lowScoreChoices = LOW_SCORE_CHOICES;
  protected readonly moodChoices = MOOD_MONTH_CHOICES;
  protected readonly weightChoices = AVERAGE_WEIGHT_CHOICES;
  protected readonly weightLabels: Record<RuleSettings['averageScoreWeight'], string> = {
    off: 'Off',
    low: 'Low',
    medium: 'Medium',
  };

  ionViewWillEnter(): void {
    this.message.set(null);
    this.rules.retry();
  }

  /** "Off", "6 months", "2 years". */
  protected gapLabel(months: number): string {
    if (!months) return 'Off';
    return months % 12 === 0 ? `${months / 12} year${months === 12 ? '' : 's'}` : `${months} months`;
  }

  protected monthsLabel(months: number): string {
    return `${months} month${months === 1 ? '' : 's'}`;
  }

  protected onOff(value: boolean): string {
    return value ? 'on' : 'off';
  }

  protected setSwitch(key: Switch, value: boolean, control?: EventTarget | null): Promise<void> {
    return this.save({ [key]: value }, control, key);
  }

  protected setNumber(key: NumberKey, value: unknown, control?: EventTarget | null): Promise<void> {
    const number = NUMBER_CHOICES[key].find((choice) => choice === Number(value));
    // A value the page does not offer is never saved (review of #20); the control shows the saved one again.
    if (number === undefined) return Promise.resolve(this.showSaved(control, key));
    return this.save({ [key]: number }, control, key);
  }

  protected setWeight(value: unknown, control?: EventTarget | null): Promise<void> {
    const weight = AVERAGE_WEIGHT_CHOICES.find((choice) => choice === value);
    if (!weight) return Promise.resolve(this.showSaved(control, 'averageScoreWeight'));
    return this.save({ averageScoreWeight: weight }, control, 'averageScoreWeight');
  }

  protected async resetAll(): Promise<void> {
    const alert = await this.alerts.create({
      header: 'Back to defaults?',
      message: 'Every rule goes back to its default. Deferrals and marks stay as they are.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Reset', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'destructive') return;
    await this.persist(() => this.rules.reset());
  }

  private async save(change: Partial<RuleSettings>, control?: EventTarget | null, key?: keyof RuleSettings) {
    const saved = await this.persist(() => this.rules.update(change));
    // A change that was not saved does not stay on the screen (review of #20).
    if (!saved && key) this.showSaved(control, key);
  }

  /** Puts the saved value back on a toggle, select or segment the user changed. */
  private showSaved(control: EventTarget | null | undefined, key: keyof RuleSettings): void {
    const element = control as { checked?: boolean; value?: unknown } | null | undefined;
    if (!element) return;
    const value = (this.rules.settings() ?? DEFAULT_RULE_SETTINGS)[key];
    if (typeof value === 'boolean') element.checked = value;
    else element.value = value;
  }

  private async persist(job: () => Promise<void>): Promise<boolean> {
    this.message.set(null);
    try {
      await job();
      return true;
    } catch {
      this.message.set('Could not save on this device. Try again.');
      return false;
    }
  }
}
