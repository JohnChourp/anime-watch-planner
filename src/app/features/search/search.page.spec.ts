import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';

import { AuthService } from '../../core/auth/auth.service';
import type { Media } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { SearchService } from '../../core/search/search.service';

import { detailsOf, SEARCH_DEBOUNCE_MS, SearchPage, titleOf } from './search.page';

const frieren = {
  id: 154587,
  title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End" },
  cover: null,
  format: 'TV',
  episodes: 28,
  status: 'FINISHED',
  season: 'FALL',
  seasonYear: 2023,
  nextEpisode: null,
} satisfies Media;

describe('SearchPage', () => {
  function render(listed: boolean, q?: string) {
    const added: unknown[] = [];
    const list = {
      entries: signal(listed ? [{ id: 5, status: 'COMPLETED', media: frieren }] : []),
      statusEdits: signal(new Map()),
      addEdits: signal(new Map()),
      canSelectStatus: () => true,
      addToList: async (...args: unknown[]) => void added.push(args),
    };
    const search = {
      state: signal('done'),
      results: signal([frieren]),
      message: signal(null),
      search: vi.fn(async () => undefined),
    };
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    if (q !== undefined)
      TestBed.overrideProvider(ActivatedRoute, {
        useValue: { snapshot: { queryParamMap: convertToParamMap({ q }) } },
      });
    TestBed.overrideProvider(ListService, { useValue: list });
    TestBed.overrideProvider(SearchService, { useValue: search });
    TestBed.overrideProvider(AuthService, { useValue: { viewer: signal({ id: 7, name: 'me' }) } });
    const fixture = TestBed.createComponent(SearchPage);
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    return { fixture, page, added, search };
  }

  it('waits for a pause in typing before searching', () => {
    const { page } = render(false);
    expect(SEARCH_DEBOUNCE_MS).toBe(500);
    expect(page.querySelector('ion-searchbar')).toBeTruthy();
    expect(page.querySelector('.hint')?.textContent).toContain('at least 3 letters');
  });

  it('starts with the words of "Search AniList" on the list, and searches them at once (B1.4)', () => {
    const { page, search } = render(false, 'frieren');
    expect(search.search).toHaveBeenCalledExactlyOnceWith('frieren');
    expect((page.querySelector('ion-searchbar') as HTMLElement & { value: string }).value).toBe('frieren');
    expect(page.querySelector('.summary')?.textContent).toContain("Frieren: Beyond Journey's End");
  });

  it('starts empty when opened from Add', () => {
    const { search } = render(false);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('focuses the search field when the page opens, so the keyboard shows', async () => {
    const { fixture, page } = render(false);
    const bar = page.querySelector('ion-searchbar') as HTMLElement & { setFocus(): Promise<void> };
    const setFocus = vi.fn(async () => undefined);
    bar.setFocus = setFocus;
    (fixture.componentInstance as unknown as { ionViewDidEnter(): void }).ionViewDidEnter();
    expect(setFocus).toHaveBeenCalledOnce();
  });

  it('opens a result and adds it with the tapped status', async () => {
    const { fixture, page, added } = render(false);
    (fixture.componentInstance as unknown as { onSearch(v: string): void }).onSearch('frieren');
    fixture.detectChanges();
    page.querySelector<HTMLButtonElement>('.summary')!.click();
    fixture.detectChanges();
    expect(page.querySelector('legend')?.textContent).toContain('Add as');
    const planning = [...page.querySelectorAll<HTMLButtonElement>('.statuses button')].find((b) =>
      b.textContent?.includes('Planning'),
    )!;
    planning.click();
    expect(added).toEqual([[frieren, 'PLANNING']]);
  });

  it('marks an anime already in the list with its status', () => {
    const { fixture, page } = render(true);
    (fixture.componentInstance as unknown as { onSearch(v: string): void }).onSearch('frieren');
    fixture.detectChanges();
    expect(page.querySelector('.badge')?.textContent).toContain('In your list');
    page.querySelector<HTMLButtonElement>('.summary')!.click();
    fixture.detectChanges();
    expect(page.querySelector('[aria-pressed="true"]')?.textContent).toContain('Completed');
  });
});

describe('titleOf and detailsOf', () => {
  it('prefers the English title and lists only known details', () => {
    expect(titleOf(frieren)).toBe("Frieren: Beyond Journey's End");
    expect(detailsOf(frieren)).toBe('2023 · TV · 28 episodes');
    expect(detailsOf({ ...frieren, seasonYear: null, format: 'MOVIE', episodes: 1 })).toBe('Movie · 1 episode');
  });
});
