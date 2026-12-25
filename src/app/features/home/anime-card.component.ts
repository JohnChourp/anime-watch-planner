import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, output } from '@angular/core';
import { Router } from '@angular/router';
import { AlertController, IonSpinner, ModalController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import { nextEpisode, nextEpisodeLabel } from '../../core/list/airing';
import type { ListEntry, ListStatus } from '../../core/list/anilist-list';
import { ListService, type OnSaved } from '../../core/list/list.service';
import { STATUS_CHOICES } from '../../core/list/status-choices';
import { CountMotionDirective } from '../../shared/count-motion.directive';
import { HapticsService } from '../../shared/haptics.service';
import { heldStatus, justCompleted } from '../../shared/just-completed';
import { windowRole } from '../../shared/screen-title.directive';
import { UndoService } from '../../shared/undo.service';

import { ScorePickerComponent } from './score-picker.component';
import { ScoreSheetComponent } from './score-sheet.component';
import { StatusSheetComponent } from './status-sheet.component';
import { SwipeRowComponent } from './swipe-row.component';

/**
 * One anime of the list (task 4.2): cover, title, episodes and +1. Open, it also shows -1, the six statuses
 * and the score (B1.1). Its top row can be swiped: right for +1, left for the six statuses (B1.5). The cover opens the
 * anime's own page (B1.2), which has the same card without that row.
 * Its own component so the list screen and later pages share one card and one style budget.
 */
@Component({
  selector: 'app-anime-card',
  templateUrl: 'anime-card.component.html',
  styleUrls: ['anime-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'card', '[attr.data-anime]': 'entry().media.id' },
  imports: [CountMotionDirective, IonSpinner, ScorePickerComponent, SwipeRowComponent],
})
export class AnimeCardComponent {
  readonly entry = input.required<ListEntry>();
  readonly title = input.required<string>();
  /** "#2 of 7 · Recap": its place in the franchise watch order (task 4.3). Empty for a franchise of one. */
  readonly order = input('');
  /** "Air date: 29 Sep 2023": the value the tab is sorted by (B1.3). Empty in title order and in the search. */
  readonly sortedBy = input('');
  readonly open = input(false);
  /** On the anime's own page (B1.2): the page shows the cover and the title, so the card has only its controls. */
  readonly onPage = input(false);
  /** Device time for "Ep 8 in 2d 4h" (B2.1): the list screen moves it on each minute. */
  readonly now = input(Date.now());
  readonly toggled = output();

  protected readonly list = inject(ListService);
  protected readonly auth = inject(AuthService);
  private readonly alerts = inject(AlertController);
  private readonly modals = inject(ModalController);
  private readonly undo = inject(UndoService);
  private readonly haptics = inject(HapticsService);
  private readonly router = inject(Router);
  private readonly card = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** True while the last-episode question is open or its write is on its way (task 4.5). */
  private asking = false;
  /** True while the sheet with the statuses is open. */
  private choosing = false;
  protected readonly statuses = STATUS_CHOICES;
  protected readonly progress = computed(() => this.list.shownProgress(this.entry()));
  /** The status on its way, or the one AniList confirmed: an Undo can be putting the one before "Completed" back. */
  private readonly status = computed(
    () => this.list.statusEdits().get(this.entry().id)?.pending ?? this.entry().status,
  );
  protected readonly check = justCompleted(() => heldStatus(this.entry(), this.list));
  protected readonly progressLabel = computed(() => `${this.progress()} / ${this.entry().media.episodes ?? '?'}`);
  /** When the next episode airs, for a show watched while it airs (B2.1); no AniList call. */
  protected readonly nextEpisode = computed(() =>
    nextEpisode(this.entry(), this.progress(), this.list.fetchedAt(), this.now()),
  );
  protected readonly nextEpisodeLabel = computed(() => {
    const next = this.nextEpisode();
    return next && nextEpisodeLabel(next, this.now());
  });

  /** Whether +1 is on: not after the last episode, and not before the app has reached AniList. */
  protected readonly canPlus = computed(() => !!this.auth.viewer() && this.canStep(this.progress() + 1));

  protected canStep(progress: number): boolean {
    const episodes = this.entry().media.episodes;
    return progress >= 0 && (episodes == null || progress <= episodes);
  }

  /** The anime's own page (B1.2, decision Α1). */
  protected openPage(): void {
    void this.router.navigate(['/anime', this.entry().media.id]);
  }

  /**
   * +1 episode, from the button or a swipe to the right (B1.5). On the last one, ask before anything is sent (decision Γ1,
   * fixed in task 4.5): AniList marks a title Completed by itself when its progress reaches the last episode, so asking
   * after the write came too late. "Completed" sends the episode and Completed in one write; "Not now" sends the episode
   * with the status it had, and puts that status back once if AniList still answers Completed. A rewatch is not asked:
   * finishing it also needs the rewatch count, which this screen does not change yet.
   */
  protected async plusOne(): Promise<void> {
    const entry = this.entry();
    const progress = this.progress() + 1;
    if (!this.canPlus()) return;
    const asks = progress === entry.media.episodes && this.status() !== 'COMPLETED' && this.status() !== 'REPEATING';
    // A second quick tap must not open a second question while the first one is on its way.
    if (asks && this.asking) return;
    this.haptics.tap();
    if (!asks) {
      await this.step(progress);
      return;
    }
    this.asking = true;
    try {
      // The answer, the status put back and the score are one change, so one Undo takes all of it back (B1.6).
      await this.undo.track(this.title(), (onSaved) => this.askLastEpisode(entry, progress, onSaved), {
        from: progress - 1,
        card: this.card,
      });
    } finally {
      this.asking = false;
    }
  }

  protected async minusOne(): Promise<void> {
    await this.step(this.progress() - 1);
  }

  /** One tap on +1 or −1, with Undo once it is saved (B1.6). */
  private step(progress: number): Promise<void> {
    const before = this.status();
    const change = async (onSaved: OnSaved) => {
      if (await this.list.changeProgress(this.entry().id, progress, undefined, onSaved)) this.feelCompleted(before);
    };
    return this.undo.track(this.title(), change, { from: this.progress(), card: this.card });
  }

  protected async chooseStatus(status: ListStatus): Promise<void> {
    const change = (onSaved: OnSaved) => this.list.changeStatus(this.entry().id, status, onSaved);
    await this.undo.track(this.title(), change, { card: this.card });
  }

  /**
   * After a swipe to the left (B1.5, decision Β1): the six statuses, on a closed card too. The swipe alone writes nothing.
   * "Completed" asks for a score, because a closed card does not show it.
   */
  protected async openStatuses(): Promise<void> {
    const status = await this.askStatus();
    const entry = this.latest();
    // The status it has already is no change, unless the last one was not confirmed.
    if (!status || !entry || !this.list.canSelectStatus(entry, status)) return;
    const change = async (onSaved: OnSaved) => {
      await this.list.changeStatus(entry.id, status, onSaved);
      if (status === 'COMPLETED') await this.askScore(onSaved);
    };
    await this.undo.track(this.title(), change, { card: this.card });
  }

  private async askStatus(): Promise<ListStatus | null> {
    if (this.choosing) return null;
    this.choosing = true;
    try {
      const sheet = await this.modals.create({
        component: StatusSheetComponent,
        componentProps: { id: this.entry().id, title: this.title() },
        cssClass: 'status-sheet',
        htmlAttributes: { 'aria-label': 'Watch status', role: windowRole() },
        breakpoints: [0, 1],
        initialBreakpoint: 1,
      });
      await sheet.present();
      const { data, role } = await sheet.onDidDismiss<ListStatus>();
      return role === 'status' && data ? data : null;
    } finally {
      this.choosing = false;
    }
  }

  protected async chooseScore(score: number): Promise<void> {
    const change = (onSaved: OnSaved) => this.list.changeScore(this.entry().id, score, onSaved);
    await this.undo.track(this.title(), change, { card: this.card });
  }

  private async askLastEpisode(entry: ListEntry, progress: number, onSaved: OnSaved): Promise<void> {
    const alert = await this.alerts.create({
      header: 'Mark as Completed?',
      message: `That is the last episode of ${this.title()}.`,
      backdropDismiss: false,
      buttons: [
        { text: 'Not now', role: 'cancel' },
        { text: 'Completed', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    const kept = this.status();
    const status = role === 'confirm' ? 'COMPLETED' : kept;
    const saved = await this.list.changeProgress(entry.id, progress, status, onSaved);
    const latest = this.latest();
    if (saved && latest && latest.status !== status) await this.list.changeStatus(latest.id, status, onSaved);
    if (saved && role === 'confirm') {
      this.feelCompleted(kept);
      await this.askScore(onSaved);
    }
  }

  /** The last episode is saved, the one of a rewatch too, and AniList holds "Completed" (B1.5, decision Γ1). */
  private feelCompleted(before: ListStatus): void {
    if (this.latest()?.status === 'COMPLETED' && before !== 'COMPLETED') this.haptics.completed();
  }

  /** The entry as the list has it now. The card itself can be gone: it leaves the tab with its old status. */
  private latest(): ListEntry | undefined {
    return this.list.entries()?.find(({ id }) => id === this.entry().id);
  }

  /**
   * The score question (B1.1), once AniList holds "Completed" and only for a title with no score yet. Asked earlier, it
   * would cover a "Completed" that failed. Skip or a swipe sends nothing.
   */
  private async askScore(onSaved: OnSaved): Promise<void> {
    const entry = this.latest();
    if (entry?.status !== 'COMPLETED' || this.list.shownScore(entry) !== 0) return;
    const sheet = await this.modals.create({
      component: ScoreSheetComponent,
      componentProps: { title: this.title() },
      cssClass: 'score-sheet',
      htmlAttributes: { 'aria-label': 'Your score?', role: windowRole() },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await sheet.present();
    const { data, role } = await sheet.onDidDismiss<number>();
    if (role !== 'score' || !data) return;
    await this.list.changeScore(entry.id, data, onSaved);
    // The card has left for the Completed tab, so its own message is out of sight.
    const { problem, message } = this.list.scoreEdits().get(entry.id) ?? {};
    if (!problem) return;
    const alert = await this.alerts.create({ header: this.title(), message, buttons: ['OK'] });
    await alert.present();
    await alert.onDidDismiss();
  }
}
