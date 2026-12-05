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

  protected setSwitch(key: Switch, value: boolean): Promise<void> {
    return this.save({ [key]: value });
  }

  protected setNumber(key: 'sequelGapMonths' | 'lowScoreThreshold' | 'moodMonths', value: unknown): Promise<void> {
    return this.save({ [key]: Number(value) });
  }

  protected setWeight(value: unknown): Promise<void> {
    const weight = AVERAGE_WEIGHT_CHOICES.find((choice) => choice === value);
    return weight ? this.save({ averageScoreWeight: weight }) : Promise.resolve();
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

  private save(change: Partial<RuleSettings>): Promise<void> {
    return this.persist(() => this.rules.update(change));
  }

  private async persist(job: () => Promise<void>): Promise<void> {
    this.message.set(null);
    try {
      await job();
    } catch {
      this.message.set('Could not save on this device. Try again.');
    }
  }
}
