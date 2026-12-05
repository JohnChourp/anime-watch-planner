import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import type { ListEntry } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { rel, testEntry } from '../../core/next/test-entries';

import { NextPage } from './next.page';

function render(entries: ListEntry[] | null): HTMLElement {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  TestBed.overrideProvider(ListService, { useValue: { entries: signal(entries) } });
  const fixture = TestBed.createComponent(NextPage);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('NextPage', () => {
  it('shows the main pick with its reasons, the moods, and the Waiting, Coming and Cleanup lists', () => {
    // Relative to today, like the page itself, so the item stays under the 2-year rule whenever the test runs.
    const thisYear = new Date().getUTCFullYear();
    const page = render([
      testEntry({ id: 10, status: 'COMPLETED', score: 10, genres: ['Sports'] }),
      testEntry({ id: 1, genres: ['Sports'], averageScore: 95 }),
      testEntry({ id: 2, episodes: 50 }),
      testEntry({ id: 3, status: 'COMPLETED', score: 9, completed: [thisYear, 1, 1], relations: [rel(4, 'SEQUEL')] }),
      testEntry({ id: 4, relations: [rel(3, 'PREQUEL'), rel(5, 'SUMMARY')] }),
      testEntry({ id: 5, format: 'MOVIE' }),
      testEntry({ id: 6, mediaStatus: 'NOT_YET_RELEASED' }),
      testEntry({ id: 7, status: 'CURRENT', progress: 40, mediaStatus: 'RELEASING', episodes: null }),
    ]);
    const main = page.querySelector('.main');
    expect(main?.querySelector('h2')?.textContent).toBe('Anime 1');
    expect(main?.querySelector('.badge')?.textContent).toBe('New');
    expect(main?.textContent).toContain('You rate Sports 10.0 on average');
    expect(main?.textContent).toContain('AniList users rate it 95%');
    expect(page.querySelector('.alternatives')?.textContent).toContain('A big binge');
    expect(page.querySelector('[aria-label="Waiting"]')?.textContent).toContain(
      `Opens 1 Jan ${thisYear + 2} · 2-year rule`,
    );
    expect(page.querySelector('[aria-label="Airing weekly"]')?.textContent).toContain('On episode 40');
    expect(page.querySelector('[aria-label="Coming"]')?.textContent).toContain('Not released yet');
    expect(page.querySelector('[aria-label="Cleanup"]')?.textContent).toContain('Anime 5');
    expect(page.querySelector('.credit')?.textContent).toContain('Rules version 2');
  });

  it('only counts the missing pieces after the pick, without a one-line watch order', () => {
    const page = render([
      testEntry({
        id: 1,
        status: 'CURRENT',
        progress: 3,
        relations: [rel(2, 'SEQUEL', 2021, { format: 'MOVIE' }), rel(3, 'SIDE_STORY', 2022, { format: 'MOVIE' })],
      }),
    ]);
    expect(page.querySelector('.main h2')?.textContent).toBe('Anime 1');
    expect(page.querySelector('[aria-label="Watch order"]')).toBeNull();
    expect(page.querySelector('.more')?.textContent?.trim()).toBe('+2 later pieces not in your list');
  });

  it('asks to load the list first when there is none', () => {
    expect(render(null).textContent).toContain('Load your list on the List page first.');
  });

  it('says when there is nothing to suggest', () => {
    expect(render([testEntry({ id: 1, status: 'COMPLETED', score: 8 })]).textContent).toContain(
      'Nothing to suggest yet',
    );
  });
});
