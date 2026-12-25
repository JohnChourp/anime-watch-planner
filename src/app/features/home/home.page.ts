import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { Browser } from '@capacitor/browser';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonLabel,
  IonRefresher,
  IonRefresherContent,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ModalController,
  type RefresherCustomEvent,
} from '@ionic/angular';
import { fromEvent } from 'rxjs';

import { AuthService } from '../../core/auth/auth.service';
import { AppDataService } from '../../core/data/app-data.service';
import { isDemo } from '../../core/demo/demo-session';
import type { ListEntry, ListStatus } from '../../core/list/anilist-list';
import { backlog, backlogLabel, BACKLOG_STATUSES, paceLabel, watchPace } from '../../core/list/backlog';
import { groupFranchises, leftOutTag, type FranchiseItem } from '../../core/list/franchise';
import { compareBy, filterLabel, isFiltering, matchesFilter, NO_FILTER, sortLabel } from '../../core/list/list-order';
import { matchesWords, searchText, searchWords, titleSearchText } from '../../core/list/list-search';
import { ListViewService } from '../../core/list/list-view.service';
import { ListService } from '../../core/list/list.service';
import { STATUS_CHOICES } from '../../core/list/status-choices';
import { ContentMarksService } from '../../core/next/content-marks.service';
import { celebrates } from '../../shared/just-completed';
import { ScreenTitleDirective, windowRole } from '../../shared/screen-title.directive';
import { SearchbarNameDirective } from '../../shared/searchbar-name.directive';

import { AnimeCardComponent } from './anime-card.component';
import { CardMotion, type Gone } from './card-motion';
import { SortSheetComponent } from './sort-sheet.component';

/** The app's privacy policy (6.1): `PRIVACY.md` of this repository, the same address as in the stores. */
export const PRIVACY_URL = 'https://github.com/JohnChourp/anime-watch-planner/blob/main/PRIVACY.md';
/** Where the data comes from, and that the app is not AniList's (6.3). The stores' texts say the same (6.4, 6.5). */
export const ANILIST_CREDIT = 'Data and cover images from AniList. Unofficial app, not affiliated with AniList.';
/** In the demo nothing comes from AniList (6.4 Β). */
export const DEMO_CREDIT = 'The anime of the demo are made up. Unofficial app, not affiliated with AniList.';

@Component({
  selector: 'app-home',
  templateUrl: 'home.page.html',
  styleUrls: ['home.page.scss', 'arrange.scss'],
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
    IonSearchbar,
    IonSegment,
    IonSegmentButton,
    IonLabel,
    RouterLink,
    AnimeCardComponent,
    ScreenTitleDirective,
    SearchbarNameDirective,
  ],
})
export class HomePage {
  protected readonly auth = inject(AuthService);
  /** The demo is open (6.4 Β): a made-up list, no AniList account. */
  protected readonly demo = computed(() => isDemo(this.auth.viewer()?.id));
  protected readonly openingDemo = signal(false);
  private readonly injector = inject(Injector);
  protected readonly signedInTitle = computed(() => {
    if (this.demo()) return 'Demo list';
    // Without a network the name comes from the list saved on this device (G4 improvements, point 7).
    const name = this.auth.viewer()?.name ?? this.list.ownerName();
    return name ? `Signed in as ${name}` : 'Signed in to AniList';
  });
  protected readonly signingIn = computed(() => this.auth.status() === 'signingIn');
  private readonly alerts = inject(AlertController);
  private askingSignOut = false;
  private sortOpen = false;
  protected readonly privacyUrl = PRIVACY_URL;
  protected readonly credit = computed(() => (this.demo() ? DEMO_CREDIT : ANILIST_CREDIT));

  protected readonly list = inject(ListService);
  private readonly marks = inject(ContentMarksService);
  private readonly view = inject(ListViewService);
  private readonly modals = inject(ModalController);
  /** One clock for every "Ep 8 in 2d 4h" (B2.1): each minute while the app runs, and at once on resume. */
  private readonly clock = signal(Date.now());
  protected readonly now = computed(() => Math.max(this.clock(), this.list.now()));
  protected readonly titleLabels = computed(() => pickerLabels(this.list.entries() ?? [], englishFirst));
  /** The same labels in romaji, for a franchise that has a piece with no English title (G4 improvements, point 6). */
  private readonly romajiLabels = computed(() => pickerLabels(this.list.entries() ?? [], romajiFirst));
  protected readonly editProblems = computed(() => {
    const problems = [];
    // A status problem shows on its card too (B1.5), so it is here only while that card is not on the page.
    for (const [id, edit] of this.list.statusEdits()) {
      if (edit.problem && !this.onPage(id)) {
        problems.push({
          id,
          title: this.titleLabels().get(edit.mediaId) ?? `Anime #${edit.mediaId}`,
          message: edit.message,
        });
      }
    }
    // A score problem shows on its card (B1.1), unless the title has left the list.
    for (const [id, edit] of this.list.scoreEdits()) {
      if (edit.problem && !this.list.entries()?.some((entry) => entry.id === id)) {
        problems.push({
          id: `score-${id}`,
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
   * Each franchise with its name and every card it has in the list, in watch order (task 4.3, B1), whatever their
   * status: the tabs and the search (B1.4) show the same cards.
   */
  private readonly named = computed(() => {
    const englishLabels = this.titleLabels();
    const romajiLabels = this.romajiLabels();
    // The user's marks beat AniList here too (task 5.9, decision Γ; review of #19).
    const marks = this.marks.marks() ?? new Map();
    const tag = (item: FranchiseItem) => leftOutTag(marks.get(item.mediaId) ?? item.role);
    return this.franchises().map(({ key, items }) => {
      const many = items.length > 1;
      const head = items.find((item) => item.format === 'TV') ?? items[0];
      // One language per franchise: if a piece has no English title, the whole group reads in romaji.
      const name = many && items.some((item) => !item.title.english) ? romajiFirst : englishFirst;
      const labels = name === romajiFirst ? romajiLabels : englishLabels;
      return {
        key,
        many,
        title: itemName(head, name),
        cards: items
          .filter((item) => item.entry)
          .map((item) => ({
            entry: item.entry as ListEntry,
            title: labels.get(item.mediaId) ?? '',
            order: [many ? `#${item.position} of ${items.length}` : '', tag(item)].filter(Boolean).join(' · '),
          })),
        missing: items.filter((item) => !item.entry).map((item) => missingLabel(item, name, tag(item))),
      };
    });
  });
  /** The order of the tab shown (B1.3); null until the saved one is read. */
  protected readonly order = computed(() => {
    const orders = this.view.orders();
    return orders && (orders[this.tab()] ?? 'title');
  });
  private readonly filter = computed(() => this.view.filterOf(this.tab()));
  protected readonly filtering = computed(() => isFiltering(this.filter()));
  /** Whether an entry shows in the tab: the filter lets it through, or its card is open (B1.3). */
  private readonly shows = computed(() => {
    const tab = this.tab();
    const filter = this.filter();
    const open = this.filtering() ? this.selectedId() : null;
    return (entry: ListEntry) => entry.status === tab && (entry.id === open || matchesFilter(entry, filter));
  });
  protected readonly groups = computed(() => (this.order() === 'title' ? this.byTitle() : this.oneByOne()));
  /**
   * The titles of the chosen status by franchise, each in watch order (task 4.3, B1). Groups go by name, so a card
   * never jumps while its episodes change. A franchise of one anime is a plain card, as before.
   */
  private readonly byTitle = computed(() => {
    const shows = this.shows();
    const counted = BACKLOG_STATUSES.includes(this.tab());
    const groups = [];
    for (const { key, many, title, cards: all, missing } of this.named()) {
      const cards = all.filter((card) => shows(card.entry)).map((card) => ({ ...card, sortedBy: '' }));
      if (!cards.length) continue;
      // What is left of a franchise's cards in this tab (B4.2); one card already shows its own episodes.
      const left = counted && cards.length > 1 ? backlogLabel(backlog(cards.map((card) => card.entry))) : null;
      groups.push({
        key,
        title: many ? title : cards[0].title,
        many,
        cards,
        missing: this.filtering() ? [] : missing,
        left,
      });
    }
    return groups.sort((a, b) => a.title.localeCompare(b.title));
  });
  /** Counts each time the cards are put in order again (B1.3). */
  private readonly sorts = signal(0);
  /**
   * The place of each anime of the tab, by media id, for the orders other than title (B1.3). It is made for the tab,
   * the order and the account shown, and again only when `sorts` moves: a +1 brings a new "last change", and a card
   * that moved at once could take the next tap of another anime. The filter does not matter here.
   */
  private readonly places = computed(() => {
    this.sorts();
    this.list.userId();
    const tab = this.tab();
    const order = this.order();
    if (!order || order === 'title') return new Map<number, number>();
    const cards = untracked(this.named)
      .flatMap((group) => group.cards)
      .filter((card) => card.entry.status === tab);
    return new Map(cards.sort(compareBy(order)).map((card, i) => [card.entry.media.id, i]));
  });
  /** The cards of the tab where they stand; an anime that joined it since waits at the end. */
  private readonly standing = computed(() => {
    const order = this.order();
    if (!order || order === 'title') return [];
    const places = this.places();
    const shows = this.shows();
    const compare = compareBy(order);
    const place = (card: { entry: ListEntry }) => places.get(card.entry.media.id) ?? places.size;
    return this.named()
      .flatMap((group) => group.cards)
      .filter((card) => shows(card.entry))
      .sort((a, b) => place(a) - place(b) || compare(a, b));
  });
  /** In an order other than title a franchise breaks into single cards, each with its "#2 of 7" (decision Α2). */
  private readonly oneByOne = computed(() => {
    const order = this.order();
    if (!order) return [];
    return this.standing().map((card) => ({
      key: card.entry.id,
      title: card.title,
      many: false,
      cards: [{ ...card, sortedBy: sortLabel(card.entry, order) }],
      missing: [],
      left: null,
    }));
  });
  /**
   * The user is pulling to refresh: the cards are put in order when it ends. AniList can take a minute, so a touch on a
   * card ends this at once: the cards then stay where they are, and the page offers the sort.
   */
  protected readonly pulling = signal(false);
  /** A new sort would move the cards the user sees, so the page offers it. */
  protected readonly outOfOrder = computed(() => {
    const order = this.order();
    if (!order || this.pulling()) return false;
    const cards = this.standing();
    return [...cards].sort(compareBy(order)).some((card, i) => card !== cards[i]);
  });
  protected readonly orderLabel = computed(() => ORDER_LABELS[this.order() ?? 'title']);
  /** "3 of 8 · TV, Airing now" while a filter is on. */
  protected readonly filteredLabel = computed(() => {
    if (!this.filtering()) return null;
    const shown = (this.list.entries() ?? []).filter(this.shows()).length;
    return `${shown} of ${this.counts().get(this.tab()) ?? 0} · ${filterLabel(this.filter())}`;
  });
  /** Episodes a day over the last 12 months, from the anime finished in them (B4.2, decision 2). */
  private readonly pace = computed(() => watchPace(this.list.entries() ?? [], this.now()));
  /**
   * "942 episodes left · about 16 days" and when they could be done, for the tab shown (B4.2): Watching, Planning,
   * Rewatching and Paused only. From the list on the device, no AniList call. With a filter, of the cards shown (B1.3).
   */
  protected readonly tabBacklog = computed(() => {
    if (!BACKLOG_STATUSES.includes(this.tab())) return null;
    const entries = (this.list.entries() ?? []).filter(this.shows());
    if (!entries.length) return null;
    const totals = backlog(entries);
    return { label: backlogLabel(totals), pace: paceLabel(totals.episodes, this.pace(), this.now()) };
  });
  /** What is typed in "Search your list" (B1.4). */
  protected readonly query = signal('');
  private readonly words = computed(() => searchWords(this.query()));
  /** While the user searches, one list of every tab's matches takes the place of the tabs (decision 3α, 2026-12-09). */
  protected readonly searching = computed(() => this.words().length > 0);
  /** The tab to come back to when the search is cleared. */
  private tabBeforeSearch: ListStatus | null = null;
  /**
   * Each entry's titles, ready to match, once per list rather than on every letter typed. The card's own name is
   * searched too, so the year and format of a namesake ("Hellsing (2006, OVA)") find it (review of #23).
   */
  private readonly searchTexts = computed(() => {
    const english = this.titleLabels();
    const romaji = this.romajiLabels();
    return new Map(
      (this.list.entries() ?? []).map(({ id, media }) => [
        id,
        [titleSearchText(media.title), searchText(english.get(media.id) ?? ''), searchText(romaji.get(media.id) ?? '')]
          .filter(Boolean)
          .join(' '),
      ]),
    );
  });
  /**
   * The cards that match the words, from all six tabs, by title, each with its tab ("Planning · #2 of 7"). On the
   * device only: no AniList call (B1.4).
   */
  protected readonly results = computed(() => {
    const words = this.words();
    if (!words.length) return [];
    const texts = this.searchTexts();
    return this.named()
      .flatMap((group) => group.cards)
      .filter((card) => matchesWords(texts.get(card.entry.id) ?? '', words))
      .map((card) => ({ ...card, order: [statusLabel(card.entry.status), card.order].filter(Boolean).join(' · ') }))
      .sort((a, b) => a.title.localeCompare(b.title) || a.entry.id - b.entry.id);
  });
  /** "3 found", or what to do when the list has nothing that matches. */
  protected readonly foundLabel = computed(() => {
    const count = this.results().length;
    return count ? `${count} found` : `Nothing in your list matches “${this.query().trim()}”.`;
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

  private readonly motion = new CardMotion(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
  /** Another page is on the screen. What changes meanwhile is simply there when the user comes back. */
  private away = false;
  /** The tab, or the words of the search: a movement never goes from one to another. */
  private readonly shownView = computed(() => (this.searching() ? `search ${this.words().join(' ')}` : this.tab()));

  /** Whether the page has the card of this entry now, in the tab or among the results of the search. */
  private onPage(id: number): boolean {
    if (this.searching()) return this.results().some((card) => card.entry.id === id);
    const shows = this.shows();
    return (this.list.entries() ?? []).some((entry) => entry.id === id && shows(entry));
  }

  constructor() {
    const timer = setInterval(() => this.clock.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => {
      if (this.view.returns()) untracked(() => this.sortOnReturn());
    });
    // Back on this page, from What next or Add for example. Not when Ionic says so: by then the place of the card is read,
    // for its cover to land on (B7.4). After a swipe from the edge on iOS the router comes last, so `away` is no help here.
    let elsewhere = false;
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (!(event instanceof NavigationEnd)) return;
        const here = event.urlAfterRedirects.split('?')[0] === '/home';
        if (here && elsewhere) this.sortOnReturn();
        elsewhere = !here;
      });
    this.moveCards();
    let width = window.innerWidth;
    fromEvent(window, 'resize')
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        if (width === window.innerWidth) return; // Only the keyboard.
        width = window.innerWidth;
        this.motion.forgetHeights();
      });
  }

  ionViewWillEnter(): void {
    this.view.file.retry();
  }

  ionViewDidEnter(): void {
    this.away = false;
    this.motion.knowHeights(); // The list or the phone may have changed meanwhile.
  }

  ionViewWillLeave(): void {
    this.away = true;
  }

  /**
   * The cards slide to their new places (B7.4). An effect of the page runs after what it reads has changed and before the
   * page is drawn again, so the old places are still there to read.
   */
  private moveCards(): void {
    let before = '';
    effect(() => {
      // Without a list nothing here may be read: the open card and the tab are worked out only when they are read, and the
      // next list would find them forgotten.
      if (!this.list.entries()) return;
      const view = this.shownView();
      this.selectedId();
      this.groups();
      this.results();
      // A note on a card ("Saving…") moves the cards under it.
      this.list.progressEdits();
      this.list.statusEdits();
      this.list.scoreEdits();
      this.now(); // "Ep 8 in 2 hours" goes when it has aired.
      const sameView = view === before;
      before = view;
      if (this.away) return;
      const play = this.motion.start();
      const drawn = () => {
        this.motion.knowHeights(); // First, so the cards slide to where they really stand.
        play(sameView, (anime) => this.whyGone(anime));
      };
      afterNextRender(drawn, { injector: this.injector });
    });
  }

  private whyGone(anime: number): Gone {
    const entry = this.list.entries()?.find(({ media }) => media.id === anime);
    if (entry?.status === this.tab()) return 'hidden';
    return entry && celebrates(entry, this.list) ? 'completed' : 'moved';
  }

  /**
   * Back on the page or in the app the cards are put in order once, at that moment, from the list on the device (B1.3).
   * What AniList answers after that moves no card. With an open card nothing moves either, also after a pull to refresh:
   * it could leave the screen.
   */
  private sortOnReturn(): void {
    if (this.selectedId() === null) this.sortAgain();
  }

  protected sortAgain(): void {
    this.sorts.update((count) => count + 1);
  }

  protected clearFilter(): void {
    this.view.setFilter(this.tab(), NO_FILTER);
  }

  protected async openSort(): Promise<void> {
    if (this.sortOpen) return; // A second quick tap opens no second sheet.
    this.sortOpen = true;
    try {
      const sheet = await this.modals.create({
        component: SortSheetComponent,
        componentProps: { tab: this.tab(), openCard: this.selectedId() },
        cssClass: 'sort-sheet',
        htmlAttributes: { 'aria-label': 'Sort & filter', role: windowRole() },
        breakpoints: [0, 1],
        initialBreakpoint: 1,
      });
      await sheet.present();
      await sheet.onDidDismiss();
    } finally {
      this.sortOpen = false;
    }
  }

  protected chooseTab(status: ListStatus): void {
    this.selectedId.set(null);
    this.tab.set(status);
  }

  protected toggle(id: number): void {
    this.selectedId.update((open) => (open === id ? null : id));
  }

  /**
   * Each letter filters at once (B1.4) and closes the open card, as on the Add page. Opening a card while searching
   * moves the hidden tab to its status, so clearing the search goes back to the tab the user was on.
   */
  protected onSearch(value: string | null | undefined): void {
    const before = this.searching();
    if (!before) this.tabBeforeSearch = this.tab();
    this.query.set(value ?? '');
    this.selectedId.set(null);
    if (before && !this.searching()) {
      if (this.tabBeforeSearch) this.tab.set(this.tabBeforeSearch);
      this.sortAgain(); // Back on the tab.
    }
  }

  /** The data service is asked for only here, so a normal start reads no extra files. */
  protected async startDemo(): Promise<void> {
    if (this.openingDemo()) return;
    this.openingDemo.set(true);
    try {
      await this.injector.get(AppDataService).startDemo();
    } finally {
      this.openingDemo.set(false);
    }
  }

  /**
   * Sign out deletes the list saved on this device, so ask first (G4 improvements, point 5). Deferrals stay: they
   * have no other copy (5.7). The question closes only
   * with one of its buttons, like the last-episode question; a second quick tap opens no second question.
   */
  protected async signOut(): Promise<void> {
    if (this.demo()) return this.auth.signOut(); // Nothing of the demo is worth a question.
    if (this.askingSignOut) return;
    this.askingSignOut = true;
    try {
      const alert = await this.alerts.create({
        header: 'Sign out?',
        message:
          'Your list stays on AniList. The copy saved on this device is deleted. Your deferrals, marks, rules, feedback and the order of your tabs stay on this device.',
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

  /**
   * Opens the policy in the browser view that the sign-in uses. A plain link goes to any app that claims github.com:
   * on a phone with the GitHub app it opened that app's sign-in instead (found on the owner's phone, 2026-12-17).
   */
  protected openPolicy(event: Event): void {
    event.preventDefault();
    void Browser.open({ url: PRIVACY_URL }).catch(() => window.open(PRIVACY_URL, '_blank', 'noopener'));
  }

  protected async refresh(event: RefresherCustomEvent): Promise<void> {
    this.pulling.set(true);
    try {
      await this.list.refresh();
    } finally {
      if (this.pulling()) this.sortOnReturn();
      this.pulling.set(false);
      await event.target.complete();
    }
  }
}

const ORDER_LABELS = {
  title: 'By title',
  changed: 'By last change',
  score: 'By your score',
  aired: 'By air date',
} as const;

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

/** "Planning": the tab a search result is in (B1.4). */
function statusLabel(status: ListStatus): string {
  return STATUS_CHOICES.find((choice) => choice.value === status)?.label ?? '';
}

function itemName(item: FranchiseItem, name: (title: Title) => string | null): string {
  return name(item.title) || `Anime #${item.mediaId}`;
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
