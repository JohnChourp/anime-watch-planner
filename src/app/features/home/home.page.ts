import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonLabel,
  IonRefresher,
  IonRefresherContent,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
  type RefresherCustomEvent,
} from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import type { ListEntry, ListStatus } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { STATUS_CHOICES } from '../../core/list/status-choices';

@Component({
  selector: 'app-home',
  templateUrl: 'home.page.html',
  styleUrls: ['home.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonContent,
    IonButton,
    IonSpinner,
    IonRefresher,
    IonRefresherContent,
    IonSegment,
    IonSegmentButton,
    IonLabel,
    RouterLink,
  ],
})
export class HomePage {
  protected readonly auth = inject(AuthService);
  protected readonly signedInTitle = computed(() => {
    const viewer = this.auth.viewer();
    return viewer ? `Signed in as ${viewer.name}` : 'Signed in to AniList';
  });
  protected readonly signingIn = computed(() => this.auth.status() === 'signingIn');

  protected readonly list = inject(ListService);
  protected readonly titleLabels = computed(() => pickerLabels(this.list.entries() ?? []));
  protected readonly editProblems = computed(() => {
    const problems = [];
    const edits = [
      ...[...this.list.statusEdits()].map(([id, edit]) => [`status-${id}`, edit] as const),
      ...[...this.list.progressEdits()].map(([id, edit]) => [`episodes-${id}`, edit] as const),
    ];
    for (const [id, edit] of edits) {
      if (edit.problem) {
        problems.push({
          id,
          title: this.titleLabels().get(edit.mediaId) ?? `Anime #${edit.mediaId}`,
          message: edit.message,
        });
      }
    }
    return problems;
  });
  protected readonly statuses = STATUS_CHOICES;
  protected readonly selectedId = linkedSignal<ListEntry[] | null, number | null>({
    source: this.list.entries,
    computation: (entries, previous) => {
      const id = previous?.value ?? null;
      return entries?.some((entry) => entry.id === id) ? id : null;
    },
  });
  protected readonly selected = computed(() => this.list.entries()?.find((entry) => entry.id === this.selectedId()));
  /** The open card's tab follows its status, so a status change keeps the card in view. Watching first. */
  protected readonly tab = linkedSignal<ListStatus | undefined, ListStatus>({
    source: () => this.selected()?.status,
    computation: (status, previous) => status ?? previous?.value ?? 'CURRENT',
  });
  protected readonly tabLabel = computed(() => STATUS_CHOICES.find((choice) => choice.value === this.tab())?.label);
  protected readonly counts = computed(() => {
    const counts = new Map<ListStatus, number>();
    for (const entry of this.list.entries() ?? []) counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
    return counts;
  });
  /** The titles of the chosen status, by name, so a card never jumps while its episodes change. */
  protected readonly cards = computed(() => {
    const labels = this.titleLabels();
    return (this.list.entries() ?? [])
      .filter((entry) => entry.status === this.tab())
      .sort((a, b) => (labels.get(a.media.id) ?? '').localeCompare(labels.get(b.media.id) ?? ''));
  });
  private readonly alerts = inject(AlertController);
  /** "437 anime · updated today", or what is happening while there is no list yet. */
  protected readonly listSummary = computed(() => {
    const entries = this.list.entries();
    const checkedAt = this.list.checkedAt();
    if (!entries || checkedAt === null) {
      if (this.list.refreshing()) {
        return 'Loading your list…';
      }
      return this.list.message() ? null : 'Pull down to load your list.';
    }
    return `${entries.length} anime · updated ${updatedLabel(checkedAt, Math.max(this.list.now(), checkedAt))}`;
  });

  protected chooseTab(status: ListStatus): void {
    this.selectedId.set(null);
    this.tab.set(status);
  }

  protected toggle(id: number): void {
    this.selectedId.update((open) => (open === id ? null : id));
  }

  protected canStep(entry: ListEntry, progress: number): boolean {
    const episodes = entry.media.episodes;
    return progress >= 0 && (episodes == null || progress <= episodes);
  }

  protected progressLabel(progress: number, episodes: number | null): string {
    return `${progress} / ${episodes ?? '?'}`;
  }

  /**
   * +1 episode. On the last one, ask before marking the title Completed (decision Γ1); "Not now" keeps its status.
   * A rewatch is not asked: finishing it also needs the rewatch count, which this screen does not change yet.
   */
  protected async plusOne(entry: ListEntry): Promise<void> {
    const progress = this.list.shownProgress(entry) + 1;
    if (!this.canStep(entry, progress)) return;
    const saving = this.list.changeProgress(entry.id, progress);
    if (progress !== entry.media.episodes || entry.status === 'COMPLETED' || entry.status === 'REPEATING') {
      return saving;
    }
    const alert = await this.alerts.create({
      header: 'Mark as Completed?',
      message: `You watched the last episode of ${this.titleLabels().get(entry.media.id)}.`,
      buttons: [
        { text: 'Not now', role: 'cancel' },
        { text: 'Completed', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role === 'confirm') await this.list.changeStatus(entry.id, 'COMPLETED');
    await saving;
  }

  protected async refresh(event: RefresherCustomEvent): Promise<void> {
    try {
      await this.list.refresh();
    } finally {
      await event.target.complete();
    }
  }
}

/** Keep familiar names for unique titles. Use the year and format for namesakes, then the media ID if needed. */
function pickerLabels(entries: ListEntry[]): Map<number, string> {
  const names = entries.map(({ media }) => media.title.english || media.title.romaji || `Anime #${media.id}`);
  const namesakes = duplicates(names);
  const qualified = entries.map(({ media }, i) => {
    const name = names[i];
    if (!namesakes.has(name)) return name;
    const format = media.format === 'MOVIE' ? 'Movie' : media.format?.replaceAll('_', ' ');
    const details = [media.seasonYear, format].filter(Boolean).join(', ');
    return details ? `${name} (${details})` : name;
  });
  const ambiguous = duplicates(qualified);
  const used = new Set(names.filter((name) => !namesakes.has(name)));
  return new Map(
    entries.map(({ media }, i) => {
      let label = qualified[i];
      if (namesakes.has(names[i])) {
        if (ambiguous.has(label) || label === names[i]) label += ` #${media.id}`;
        while (used.has(label)) label += ` #${media.id}`;
        used.add(label);
      }
      return [media.id, label];
    }),
  );
}

function duplicates(labels: string[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const label of labels) {
    if (seen.has(label)) repeated.add(label);
    seen.add(label);
  }
  return repeated;
}

/** "today", "yesterday" or "N days ago", by the calendar on this device. */
export function updatedLabel(fetchedAt: number, now: number): string {
  const day = (ms: number) => {
    const d = new Date(ms);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  };
  const days = day(now) - day(fetchedAt);
  if (days <= 0) {
    return 'today';
  }
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
