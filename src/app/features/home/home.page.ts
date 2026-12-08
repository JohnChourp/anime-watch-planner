import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, linkedSignal, signal } from '@angular/core';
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
import { groupFranchises, type FranchiseItem } from '../../core/list/franchise';
import { ListService } from '../../core/list/list.service';
import { STATUS_CHOICES } from '../../core/list/status-choices';
import { ContentMarksService } from '../../core/next/content-marks.service';

import { AnimeCardComponent } from './anime-card.component';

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
    AnimeCardComponent,
  ],
})
export class HomePage {
  protected readonly auth = inject(AuthService);
  protected readonly signedInTitle = computed(() => {
    // Without a network the name comes from the list saved on this device (G4 improvements, point 7).
    const name = this.auth.viewer()?.name ?? this.list.ownerName();
    return name ? `Signed in as ${name}` : 'Signed in to AniList';
  });
  protected readonly signingIn = computed(() => this.auth.status() === 'signingIn');
  private readonly alerts = inject(AlertController);
  private askingSignOut = false;

  protected readonly list = inject(ListService);
  private readonly marks = inject(ContentMarksService);
  /** One clock for every "Ep 8 in 2d 4h" (B2.1): each minute while the app runs, and at once on resume. */
  private readonly clock = signal(Date.now());
  protected readonly now = computed(() => Math.max(this.clock(), this.list.now()));
  protected readonly titleLabels = computed(() => pickerLabels(this.list.entries() ?? [], englishFirst));
  /** The same labels in romaji, for a franchise that has a piece with no English title (G4 improvements, point 6). */
  private readonly romajiLabels = computed(() => pickerLabels(this.list.entries() ?? [], romajiFirst));
  protected readonly editProblems = computed(() => {
    const problems = [];
    for (const [id, edit] of this.list.statusEdits()) {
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
  protected readonly franchises = computed(() => groupFranchises(this.list.entries() ?? []));
  /**
   * The titles of the chosen status by franchise, each in watch order (task 4.3, B1). Groups go by name, so a card
   * never jumps while its episodes change. A franchise of one anime is a plain card, as before.
   */
  protected readonly groups = computed(() => {
    const englishLabels = this.titleLabels();
    const romajiLabels = this.romajiLabels();
    const tab = this.tab();
    // The user's marks beat AniList here too (task 5.9, decision Γ; review of #19).
    const marks = this.marks.marks() ?? new Map();
    const tag = (item: FranchiseItem) => leftOutTag(marks.get(item.mediaId) ?? item.role);
    const groups = [];
    for (const { key, items } of this.franchises()) {
      const cards = items.filter((item) => item.entry?.status === tab);
      if (!cards.length) continue;
      const many = items.length > 1;
      const head = items.find((item) => item.format === 'TV') ?? items[0];
      // One language per franchise: if a piece has no English title, the whole group reads in romaji.
      const name = many && items.some((item) => !item.title.english) ? romajiFirst : englishFirst;
      const labels = name === romajiFirst ? romajiLabels : englishLabels;
      groups.push({
        key,
        title: many ? itemName(head, name) : (labels.get(cards[0].mediaId) ?? ''),
        many,
        cards: cards.map((item) => ({
          entry: item.entry as ListEntry,
          title: labels.get(item.mediaId) ?? '',
          order: [many ? `#${item.position} of ${items.length}` : '', tag(item)].filter(Boolean).join(' · '),
        })),
        missing: items.filter((item) => !item.entry).map((item) => missingLabel(item, name, tag(item))),
      });
    }
    return groups.sort((a, b) => a.title.localeCompare(b.title));
  });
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

  constructor() {
    const timer = setInterval(() => this.clock.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected chooseTab(status: ListStatus): void {
    this.selectedId.set(null);
    this.tab.set(status);
  }

  protected toggle(id: number): void {
    this.selectedId.update((open) => (open === id ? null : id));
  }

  /**
   * Sign out deletes the list saved on this device, so ask first (G4 improvements, point 5). Deferrals stay: they
   * have no other copy (5.7). The question closes only
   * with one of its buttons, like the last-episode question; a second quick tap opens no second question.
   */
  protected async signOut(): Promise<void> {
    if (this.askingSignOut) return;
    this.askingSignOut = true;
    try {
      const alert = await this.alerts.create({
        header: 'Sign out?',
        message:
          'Your list stays on AniList. The copy saved on this device is deleted. Your deferrals, marks, rules and feedback stay on this device.',
        backdropDismiss: false,
        buttons: [
          { text: 'Cancel', role: 'cancel' },
          { text: 'Sign out', role: 'confirm' },
        ],
      });
      await alert.present();
      const { role } = await alert.onDidDismiss();
      if (role === 'confirm') await this.auth.signOut();
    } finally {
      this.askingSignOut = false;
    }
  }

  protected async refresh(event: RefresherCustomEvent): Promise<void> {
    try {
      await this.list.refresh();
    } finally {
      await event.target.complete();
    }
  }
}

type Title = FranchiseItem['title'];
const englishFirst = (title: Title) => title.english || title.romaji;
const romajiFirst = (title: Title) => title.romaji || title.english;

/** Keep familiar names for unique titles. Use the year and format for namesakes, then the media ID if needed. */
function pickerLabels(entries: ListEntry[], name: (title: Title) => string | null): Map<number, string> {
  const names = entries.map(({ media }) => name(media.title) || `Anime #${media.id}`);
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

function itemName(item: FranchiseItem, name: (title: Title) => string | null): string {
  return name(item.title) || `Anime #${item.mediaId}`;
}

/**
 * "Recap" or "Filler": names the role only, whether or not the user leaves them out of the plan (CT-1, a setting since
 * task 5.6); the other roles are not named on the list.
 */
function leftOutTag(role: FranchiseItem['role']): string {
  return role === 'recap' ? 'Recap' : role === 'filler' ? 'Filler' : '';
}

/** "Season 2 (TV)", "Chronicle (Movie, recap)": a piece of the franchise the list does not have. */
function missingLabel(item: FranchiseItem, name: (title: Title) => string | null, tag: string): string {
  const format = item.format === 'MOVIE' ? 'Movie' : item.format?.replaceAll('_', ' ');
  const details = [format, tag.toLowerCase()].filter(Boolean).join(', ');
  return details ? `${itemName(item, name)} (${details})` : itemName(item, name);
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
