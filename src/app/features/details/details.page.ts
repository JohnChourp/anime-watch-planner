import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  type ElementRef,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Browser } from '@capacitor/browser';
import { IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonSpinner, IonToolbar } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import { isDemo } from '../../core/demo/demo-session';
import { DetailsService } from '../../core/details/details.service';
import type { ListEntry } from '../../core/list/anilist-list';
import { groupFranchises, leftOutTag } from '../../core/list/franchise';
import { airedLabel, formatLabel } from '../../core/list/list-order';
import { ListService } from '../../core/list/list.service';
import { ContentMarksService } from '../../core/next/content-marks.service';
import { heldStatus, justCompleted } from '../../shared/just-completed';
import { ScreenTitleDirective } from '../../shared/screen-title.directive';
import { AnimeCardComponent } from '../home/anime-card.component';

type Media = ListEntry['media'];

const AIRING: Readonly<Record<string, string>> = {
  FINISHED: 'Finished',
  RELEASING: 'Airing now',
  NOT_YET_RELEASED: 'Not out yet',
  CANCELLED: 'Cancelled',
  HIATUS: 'On a break',
};

/**
 * The page of one anime of the list (B1.2), for "do I want to watch this?". It opens at once with what the phone has;
 * the summary, the studio and the end date come from AniList the first time. Its controls are those of the open card.
 */
@Component({
  selector: 'app-details',
  templateUrl: 'details.page.html',
  styleUrls: ['details.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonContent,
    IonButton,
    IonSpinner,
    AnimeCardComponent,
    ScreenTitleDirective,
  ],
})
export class DetailsPage {
  private readonly list = inject(ListService);
  private readonly marks = inject(ContentMarksService);
  private readonly details = inject(DetailsService);
  private readonly auth = inject(AuthService);
  /** AniList's id of the anime. Ionic makes a new page for another anime. */
  private readonly mediaId = Number(inject(ActivatedRoute).snapshot.paramMap.get('id'));
  /** For "Ep 8 in 2d 4h", as on the list. */
  private readonly clock = signal(Date.now());
  private readonly text = viewChild<ElementRef<HTMLElement>>('text');

  protected readonly now = computed(() => Math.max(this.clock(), this.list.now()));
  protected readonly demo = computed(() => isDemo(this.auth.viewer()?.id));
  protected readonly entry = computed(() => this.list.entries()?.find(({ media }) => media.id === this.mediaId));
  protected readonly check = justCompleted(() => {
    const entry = this.entry();
    return entry && heldStatus(entry, this.list);
  });
  protected readonly title = computed(() => {
    const { english, romaji } = this.entry()?.media.title ?? {};
    return english || romaji || `Anime #${this.mediaId}`;
  });
  /** The lines under the title: its other title, "TV · 28 episodes · 24 min" and "Fall 2023 · Finished". */
  protected readonly headLines = computed(() => {
    const media = this.entry()?.media;
    if (!media) return [];
    const { romaji } = media.title;
    // "NARUTO" under "Naruto" is no other title.
    const same = romaji?.toLowerCase() === this.title().toLowerCase();
    return [same ? '' : romaji, sizeLabel(media), seasonLabel(media)].filter(Boolean);
  });

  /** Why there is no anime to show. Without a list the sign-in may have ended, and it says so. */
  protected readonly missing = computed(() =>
    this.list.entries()
      ? 'This anime is not in your list now.'
      : (this.auth.message() ?? 'Your list is not on this device yet.'),
  );

  protected readonly state = computed(() => this.details.known().get(this.mediaId));
  private readonly loaded = computed(() => {
    const state = this.state();
    return state?.state === 'done' ? state.details : null;
  });
  protected readonly summary = computed(() => this.loaded()?.summary);
  /** The summary without its empty lines: one of the 5 would show only "…". */
  protected readonly firstLines = computed(() => this.summary()?.replace(/\n+/g, '\n'));
  /** What the page says in place of the summary. */
  protected readonly message = computed(() => {
    const state = this.state();
    return state && state.state !== 'done' ? state.message : null;
  });
  /** The summary has more than its first 5 lines (decision Β1). */
  protected readonly long = signal(false);
  protected readonly whole = signal(false);

  /** "#2 of 7 · Recap": its place in the watch order, as on the card. */
  private readonly place = computed(() => {
    for (const { items } of groupFranchises(this.list.entries() ?? [])) {
      const item = items.find(({ mediaId }) => mediaId === this.mediaId);
      if (!item) continue;
      const tag = leftOutTag(this.marks.marks()?.get(item.mediaId) ?? item.role);
      return [items.length > 1 ? `#${item.position} of ${items.length}` : '', tag].filter(Boolean).join(' · ');
    }
    return '';
  });
  /** The studio's row is there from the start, so nothing under it moves when the answer comes. */
  protected readonly facts = computed(() => {
    const media = this.entry()?.media;
    if (!media) return [];
    const state = this.state()?.state;
    const noStudio = state === 'done' ? 'Not known' : state === 'error' ? 'Not loaded' : '…';
    return [
      { name: 'Genres', value: media.genres?.join(', ') },
      { name: 'Studio', value: this.loaded()?.studios.join(', ') || noStudio },
      { name: 'Air date', value: this.aired(media) },
      { name: 'AniList average', value: media.averageScore ? `${media.averageScore}%` : null },
      { name: 'Franchise', value: this.place() },
    ].filter(({ value }) => value);
  });
  /** "Started 1 Mar 2026 · Finished 5 Apr 2026": the user's own dates. */
  protected readonly dates = computed(() => {
    const [started, finished] = [airedLabel(this.entry()?.startedAt), airedLabel(this.entry()?.completedAt)];
    return [started && `Started ${started}`, finished && `Finished ${finished}`].filter(Boolean).join(' · ');
  });

  constructor() {
    const timer = setInterval(() => this.clock.set(Date.now()), 60_000);
    const closed = this.details.watch(this.mediaId);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      closed();
    });
    // Once, when the page opens: a change of the entry must not send a failed call again.
    const listed = computed(() => !!this.entry());
    effect(() => {
      if (listed()) untracked(() => this.load());
    });
    // Also after the phone is turned, or its text size changes.
    effect((onCleanup) => {
      const text = this.text()?.nativeElement;
      if (!text) return;
      const sized = new ResizeObserver(() => {
        if (!this.whole()) this.long.set(text.scrollHeight > text.clientHeight + 1);
      });
      sized.observe(text);
      onCleanup(() => sized.disconnect());
    });
  }

  protected load(): void {
    void this.details.load(this.mediaId);
  }

  /** In the browser view that the sign-in uses (decision Γ1). */
  protected openAniList(): void {
    const url = `https://anilist.co/anime/${this.mediaId}`;
    void Browser.open({ url }).catch(() => window.open(url, '_blank', 'noopener'));
  }

  /** "29 Sep 2023 – 22 Mar 2024"; one date for a movie, and while the end is not known. */
  private aired({ startDate }: Media): string | null {
    const [start, end] = [airedLabel(startDate), airedLabel(this.loaded()?.endDate)];
    if (!start) return end && `until ${end}`;
    return end && end !== start ? `${start} – ${end}` : start;
  }
}

/** "TV · 28 episodes · 24 min", "Movie · 108 min": only what AniList knows. */
function sizeLabel({ format, episodes, duration }: Media): string {
  return [
    format && formatLabel(format),
    episodes && episodes > 1 ? `${episodes} episodes` : '',
    duration ? `${duration} min` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "Fall 2023 · Finished". */
function seasonLabel({ season, seasonYear, startDate, status }: Media): string {
  const year = seasonYear ?? startDate?.year;
  const name = season && year ? `${season[0]}${season.slice(1).toLowerCase()} ${year}` : year;
  return [name, status && AIRING[status]].filter(Boolean).join(' · ');
}
