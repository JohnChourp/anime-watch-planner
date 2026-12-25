import { signal } from '@angular/core';

import type { ListEntry, ListStatus } from '../core/list/anilist-list';

import { justCompleted } from './just-completed';

describe('justCompleted (B7.4)', () => {
  function setUp(first?: ListStatus) {
    const statusEdits = signal(new Map<number, { pending: ListStatus | null; undo?: boolean }>());
    const progressEdits = signal(new Map<number, { status?: ListStatus }>());
    const as = (status?: ListStatus) => (status ? ({ id: 1, status } as ListEntry) : undefined);
    const entry = signal(as(first));
    const page = () => {
      const check = justCompleted(entry, { statusEdits, progressEdits });
      check();
      return check;
    };
    const check = page();
    return {
      check,
      page,
      /** AniList's answer: always a new entry. */
      answer: (status?: ListStatus) => (entry.set(as(status)), check()),
      choose: (pending: ListStatus | null, undo?: boolean) => (
        statusEdits.set(new Map([[1, { pending, undo }]])),
        check()
      ),
      send: (status?: ListStatus) => (progressEdits.set(new Map([[1, { status }]])), check()),
    };
  }

  it('says so once AniList has saved Completed, until it is set back', () => {
    const { check, choose, answer } = setUp('CURRENT');
    expect(choose('COMPLETED')).toBe(false);
    expect(answer('COMPLETED')).toBe(true);
    expect(choose(null)).toBe(true); // "Saving…" is over.
    check.set(false);
    expect(answer('COMPLETED')).toBe(false); // A score, for example.
  });

  it('says nothing for a title that is Completed already, nor when its list comes in, nor for another status', () => {
    expect(setUp('COMPLETED').check()).toBe(false);
    expect(setUp().answer('COMPLETED')).toBe(false);
    expect(setUp('CURRENT').answer('PAUSED')).toBe(false);
  });

  it('says nothing when a Completed title keeps its status because the change was not saved', () => {
    const { choose } = setUp('COMPLETED');
    expect(choose('PAUSED')).toBe(false);
    expect(choose(null)).toBe(false);
  });

  it('says nothing after "Not now", when AniList answers Completed all the same (4.5)', () => {
    const { send, choose, answer } = setUp('CURRENT');
    send('CURRENT');
    expect(answer('COMPLETED')).toBe(false);
    expect(choose('CURRENT')).toBe(false);
    expect(choose(null)).toBe(false); // Also when it could not be put back.
  });

  it('says nothing when Undo brings Completed back', () => {
    const { choose, answer } = setUp('PAUSED');
    choose('COMPLETED', true);
    expect(answer('COMPLETED')).toBe(false);
  });

  it('is shown in one place: the card behind the page does not say it again, but does the next time', () => {
    const { page, answer } = setUp('CURRENT');
    const card = page();
    expect(answer('COMPLETED')).toBe(true);
    expect(card()).toBe(false);
    answer('CURRENT');
    expect(card()).toBe(false);
    expect(answer('COMPLETED')).toBe(true);
  });
});
