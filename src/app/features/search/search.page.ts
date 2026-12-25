import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonSearchbar,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import { isDemo } from '../../core/demo/demo-session';
import type { ListStatus, Media } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { STATUS_CHOICES } from '../../core/list/status-choices';
import { MIN_SEARCH_LENGTH, searchable, SearchService } from '../../core/search/search.service';
import { ScreenTitleDirective } from '../../shared/screen-title.directive';
import { SearchbarNameDirective } from '../../shared/searchbar-name.directive';

/** Typing must pause this long before a search is sent (task 4.1). */
export const SEARCH_DEBOUNCE_MS = 500;

/** Add page (task 4.1): search AniList, choose an anime, tap one of the six states to add it. */
@Component({
  selector: 'app-search',
  templateUrl: 'search.page.html',
  styleUrls: ['search.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonContent,
    IonSearchbar,
    IonSpinner,
    ScreenTitleDirective,
    SearchbarNameDirective,
  ],
})
export class SearchPage {
  protected readonly auth = inject(AuthService);
  protected readonly list = inject(ListService);
  protected readonly search = inject(SearchService);
  protected readonly statuses = STATUS_CHOICES;
  protected readonly debounce = SEARCH_DEBOUNCE_MS;
  protected readonly minLength = MIN_SEARCH_LENGTH;
  protected readonly text = signal('');
  protected readonly long = computed(() => searchable(this.text()));
  protected readonly openId = signal<number | null>(null);
  protected readonly titleOf = titleOf;
  protected readonly detailsOf = detailsOf;
  /** The list entry of each anime already in the list, by media id. */
  protected readonly listed = computed(() => new Map((this.list.entries() ?? []).map((e) => [e.media.id, e])));
  protected readonly canEdit = computed(() => !!this.auth.viewer() && this.list.entries() !== null);
  /** The demo searches its own few anime (6.4 Β), so the page says which words find some. */
  protected readonly demo = computed(() => isDemo(this.auth.viewer()?.id));
  private readonly searchbar = viewChild(IonSearchbar);
  /** The words of "Search AniList" on the list, when the user's own list had nothing that matched (B1.4). */
  protected readonly initial = inject(ActivatedRoute).snapshot.queryParamMap.get('q') ?? '';

  constructor() {
    if (this.initial) this.onSearch(this.initial);
  }

  /** The page is for typing: focus the field so the keyboard opens at once (G4 improvements, point 1). */
  ionViewDidEnter(): void {
    void this.searchbar()?.setFocus();
  }

  protected onSearch(value: string | null | undefined): void {
    this.text.set(value ?? '');
    this.openId.set(null);
    void this.search.search(value ?? '');
  }

  protected toggle(media: Media): void {
    this.openId.update((id) => (id === media.id ? null : media.id));
  }

  protected choose(media: Media, status: ListStatus): void {
    void this.list.addToList(media, status);
  }

  /** The status shown as chosen: the one in the list, or the one on its way there. */
  protected current(media: Media): ListStatus | null {
    const entry = this.listed().get(media.id);
    if (entry) return this.list.statusEdits().get(entry.id)?.pending ?? entry.status;
    return this.list.addEdits().get(media.id)?.pending ?? null;
  }

  protected busy(media: Media): boolean {
    const entry = this.listed().get(media.id);
    return entry ? false : !!this.list.addEdits().get(media.id)?.pending;
  }

  /** A status change speaks first; "Added …" stays once the new entry shows in the list. */
  protected feedback(media: Media): string | null {
    const entry = this.listed().get(media.id);
    const change = entry && this.list.statusEdits().get(entry.id);
    return change?.message ?? this.list.addEdits().get(media.id)?.message ?? null;
  }

  protected selectable(media: Media, status: ListStatus): boolean {
    const entry = this.listed().get(media.id);
    return entry ? this.list.canSelectStatus(entry, status) : !this.busy(media);
  }
}

/** "Sousou no Frieren", in English when AniList has an English title. */
export function titleOf(media: Media): string {
  return media.title.english || media.title.romaji || `Anime #${media.id}`;
}

/** "2023 · TV · 28 episodes": only the parts AniList knows. */
export function detailsOf(media: Media): string {
  const format = media.format === 'MOVIE' ? 'Movie' : media.format?.replaceAll('_', ' ');
  const episodes = media.episodes ? `${media.episodes} episode${media.episodes === 1 ? '' : 's'}` : null;
  return [media.seasonYear, format, episodes].filter(Boolean).join(' · ');
}
