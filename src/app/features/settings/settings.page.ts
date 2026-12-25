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
  NavController,
  ToastController,
} from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import { AppDataService, DataProblem, checkImportSize } from '../../core/data/app-data.service';
import { isDemo } from '../../core/demo/demo-session';
import { ListService } from '../../core/list/list.service';
import { DEFAULT_RULE_SETTINGS, type RuleSettings } from '../../core/next/rule-settings';
import {
  AVERAGE_WEIGHT_CHOICES,
  LOW_SCORE_CHOICES,
  MOOD_MONTH_CHOICES,
  RuleSettingsService,
  SEQUEL_GAP_CHOICES,
} from '../../core/next/rule-settings.service';
import { ScreenTitleDirective } from '../../shared/screen-title.directive';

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
    ScreenTitleDirective,
  ],
})
export class SettingsPage {
  protected readonly list = inject(ListService);
  protected readonly rules = inject(RuleSettingsService);
  private readonly alerts = inject(AlertController);
  private readonly auth = inject(AuthService);
  protected readonly message = signal<string | null>(null);
  /** Export and import (B6.1). */
  protected readonly data = inject(AppDataService);
  protected readonly dataMessage = signal<string | null>(null);
  protected readonly dataBusy = signal(false);
  /** Deleting everything (6.2): the page shows only this until it ends. */
  protected readonly deleting = signal(false);
  private readonly nav = inject(NavController);
  private readonly toasts = inject(ToastController);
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
    this.dataMessage.set(null);
    this.rules.retry();
    this.data.retry();
  }

  /** Writes the export file and opens the share sheet (B6.1). */
  protected async exportData(): Promise<void> {
    await this.dataJob(async () => {
      await this.data.export();
      return null;
    }, 'Could not export on this device. Try again.');
  }

  /** The file the user picked: asks, then replaces what is here (B6.1, decision Α). */
  protected async importData(picker: HTMLInputElement): Promise<void> {
    const file = picker.files?.[0];
    picker.value = ''; // The same file can be picked again.
    if (!file) return;
    this.dataMessage.set(null);
    try {
      checkImportSize(file.size); // Before anything reads it (review 3 of #27).
    } catch (error) {
      this.dataMessage.set((error as Error).message);
      return;
    }
    const alert = await this.alerts.create({
      header: 'Replace your data?',
      message:
        'Your deferrals, marks, rules and "Not for me" answers on this phone are replaced with the ones in the file. ' +
        'What is here now is kept in a copy on this phone.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Replace', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'destructive') return;
    await this.dataJob(async () => {
      await this.data.import(await file.text());
      return 'Imported. What was here before is kept in a copy on this phone.';
    }, 'The import did not finish. What was here before is kept in a copy on this phone. Try again.');
  }

  /** "Delete data on this phone" (6.2): asks, deletes everything and signs out, then goes to the sign-in screen. */
  protected async deleteData(): Promise<void> {
    if (this.dataBusy()) return;
    this.dataBusy.set(true);
    this.dataMessage.set(null);
    try {
      const demo = isDemo(this.list.userId());
      const alert = await this.alerts.create({
        header: demo ? 'Delete the demo’s data?' : 'Delete your data on this phone?',
        message: demo
          ? 'This ends the demo and deletes what you changed in it. The data of AniList accounts on this phone stays.'
          : // Short enough to show whole on a 360 px wide phone, where Ionic cuts a longer one and scrolls it.
            'This signs you out and deletes the list, deferrals, marks, rules and "Not for me" answers of every AniList ' +
            'account on this phone. It cannot be undone: export first to keep them. Your list on AniList and files you ' +
            'sent stay. Covers may stay for a while, and AniList may still remember you at sign-in.',
        backdropDismiss: false,
        buttons: [
          { text: 'Cancel', role: 'cancel' },
          { text: 'Delete', role: 'destructive' },
        ],
      });
      await alert.present();
      const { role } = await alert.onDidDismiss();
      if (role !== 'destructive') return;
      this.deleting.set(true);
      let result = demo ? 'The demo’s data was deleted.' : 'Your data on this phone was deleted.';
      try {
        await this.data.deleteAll();
      } catch (error) {
        result = error instanceof DataProblem ? error.message : 'The deletion did not finish. Try again.';
        if (this.auth.status() === 'signedIn') {
          this.dataMessage.set(result);
          return;
        }
      }
      await this.nav.navigateRoot('/home');
      const toast = await this.toasts.create({ message: result, duration: 5000, position: 'bottom' });
      await toast.present();
    } finally {
      this.deleting.set(false);
      this.dataBusy.set(false);
    }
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

  private async dataJob(job: () => Promise<string | null>, failed: string): Promise<void> {
    if (this.dataBusy()) return;
    this.dataBusy.set(true);
    this.dataMessage.set(null);
    try {
      this.dataMessage.set(await job());
    } catch (error) {
      this.dataMessage.set(error instanceof DataProblem ? error.message : failed);
    } finally {
      this.dataBusy.set(false);
    }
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
