import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AlertController } from '@ionic/angular';

import type { ListEntry } from '../../core/list/anilist-list';
import { ListService } from '../../core/list/list.service';
import { DeferralService } from '../../core/next/deferral.service';
import type { Deferral } from '../../core/next/rule-settings';
import { rel, testEntry } from '../../core/next/test-entries';

import { NextPage } from './next.page';

/** The page's protected parts that the deferral tests drive, as the template does. */
interface PageParts {
  editor(): { day: string; existing: Deferral[]; pieces: { mediaId: number; skip: boolean }[] } | null;
  canSave(): boolean;
  message(): string | null;
  openEditor(entry: ListEntry, franchiseKey: number): void;
  setDay(day: string): void;
  move(index: number, step: -1 | 1): void;
  toggleSkip(index: number): void;
  save(): Promise<void>;
  remove(): Promise<void>;
}

let fixture: ComponentFixture<NextPage>;
let deferrals: ReturnType<typeof deferralMock>;
let alertRole = 'destructive';

function deferralMock(saved: Deferral[] | null) {
  const list = signal<readonly Deferral[] | null>(saved);
  return {
    deferrals: list,
    put: vi.fn(async (d: Deferral, replaces: readonly number[] = []) =>
      list.update((all) => [...(all ?? []).filter((x) => x.mediaId !== d.mediaId && !replaces.includes(x.mediaId)), d]),
    ),
    remove: vi.fn(async (ids: readonly number[]) =>
      list.update((all) => (all ?? []).filter((x) => !ids.includes(x.mediaId))),
    ),
  };
}

function render(entries: ListEntry[] | null, saved: Deferral[] | null = []): HTMLElement {
  deferrals = deferralMock(saved);
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  TestBed.overrideProvider(ListService, { useValue: { entries: signal(entries) } });
  TestBed.overrideProvider(DeferralService, { useValue: deferrals });
  TestBed.overrideProvider(AlertController, {
    useValue: {
      create: async () => ({ present: async () => undefined, onDidDismiss: async () => ({ role: alertRole }) }),
    },
  });
  fixture = TestBed.createComponent(NextPage);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const parts = () => fixture.componentInstance as unknown as PageParts;

/** A JUJUTSU KAISEN-like franchise: the movie 10 comes before season 1 on AniList, season 3 is still to watch. */
const done = { status: 'COMPLETED' as const, score: 10, completed: [2020, 1, 1] as [number, number, number] };
const jjk = () => [
  testEntry({ ...done, id: 10, format: 'MOVIE', episodes: 1, relations: [rel(1, 'SEQUEL')] }),
  testEntry({ ...done, id: 1, relations: [rel(10, 'PREQUEL'), rel(2, 'SEQUEL', 2023)] }),
  testEntry({ ...done, id: 2, year: 2023, relations: [rel(1, 'PREQUEL'), rel(3, 'SEQUEL', 2026)] }),
  testEntry({ id: 3, year: 2026, relations: [rel(2, 'PREQUEL', 2023)] }),
];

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
    expect(page.querySelector('.credit')?.textContent).toContain('Rules version 3');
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
  it('shows nothing until the deferrals are read, so a held franchise never shows for a moment', () => {
    const page = render(jjk(), null);
    expect(page.querySelector('.main')).toBeNull();
    expect(page.textContent).not.toContain('Load your list');
  });

  it('defers a franchise with its own order and a skipped piece, and lists it under Waiting (5.7)', async () => {
    const page = render(jjk());
    expect(page.querySelector('.main h2')?.textContent).toBe('Anime 3');
    expect(page.querySelector('.main .defer')?.textContent?.trim()).toBe('Defer');
    const pick = jjk()[3];
    parts().openEditor(pick, 1);
    expect(
      parts()
        .editor()
        ?.pieces.map((p) => p.mediaId),
    ).toEqual([10, 1, 2, 3]);
    expect(parts().canSave()).toBe(false);
    parts().setDay('2099-11-01');
    parts().move(0, 1);
    parts().move(0, -1); // the first piece never moves up
    parts().toggleSkip(2);
    parts().toggleSkip(2);
    expect(parts().canSave()).toBe(true);
    await parts().save();
    expect(deferrals.put).toHaveBeenCalledWith(
      { mediaId: 3, notBefore: new Date(Date.UTC(2099, 10, 1)), order: [1, 10, 2, 3], skip: [] },
      [],
    );
    expect(parts().editor()).toBeNull();
    fixture.detectChanges();
    expect(page.querySelector('.main')).toBeNull();
    const waiting = page.querySelector('[aria-label="Waiting"]');
    expect(waiting?.textContent).toContain('Opens 1 Nov 2099 · deferred');
    expect(waiting?.querySelector('ion-button')?.getAttribute('aria-label')).toBe('Edit deferral of Anime 3');
  });

  it('opens a saved deferral with its date, order and skipped pieces, and keeps them after the date (decision Γ)', () => {
    const saved = { mediaId: 3, notBefore: new Date(Date.UTC(2020, 0, 1)), order: [1, 10, 2, 3], skip: [10] };
    const page = render(jjk(), [saved]);
    expect(page.querySelector('.main .defer')?.textContent?.trim()).toBe('Edit deferral');
    expect(page.querySelector('[aria-label="Watch order"]')?.textContent).not.toContain('Anime 10');
    parts().openEditor(jjk()[3], 1);
    const editor = parts().editor();
    expect(editor?.day).toBe('2020-01-01');
    expect(editor?.existing).toEqual([saved]);
    expect(editor?.pieces.map((p) => [p.mediaId, p.skip])).toEqual([
      [1, false],
      [10, true],
      [2, false],
      [3, false],
    ]);
  });

  it('removes a deferral only after the in-app confirm', async () => {
    const saved = { mediaId: 3, notBefore: new Date(Date.UTC(2099, 0, 1)), order: [], skip: [] };
    render(jjk(), [saved]);
    parts().openEditor(jjk()[3], 1);
    alertRole = 'cancel';
    await parts().remove();
    expect(deferrals.remove).not.toHaveBeenCalled();
    alertRole = 'destructive';
    await parts().remove();
    expect(deferrals.remove).toHaveBeenCalledWith([3]);
    expect(parts().editor()).toBeNull();
  });

  it('keeps the sheet open with a message when the device cannot save', async () => {
    render(jjk());
    deferrals.put.mockRejectedValueOnce(new Error('Disk full'));
    parts().openEditor(jjk()[3], 1);
    parts().setDay('2099-01-01');
    await parts().save();
    expect(parts().editor()).not.toBeNull();
    expect(parts().message()).toBe('Could not save on this device. Try again.');
  });
  it('lists the other suggestions under More suggestions, each with Defer (5.7)', () => {
    const page = render([1, 2, 3, 4, 5, 6].map((id) => testEntry({ id })));
    const more = page.querySelector('[aria-label="More suggestions"]');
    const buttons = [...(more?.querySelectorAll('ion-button') ?? [])];
    expect(buttons.length).toBe(4); // six, less the main pick and the one "new" mood
    expect(buttons[0].getAttribute('aria-label')).toMatch(/^Defer Anime \d$/);
    expect(more?.textContent).toContain('New · 12 episodes');
  });
});
