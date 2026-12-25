import { signal } from '@angular/core';

import type { ListEntry, ListStatus } from '../core/list/anilist-list';

import { heldStatus, justCompleted } from './just-completed';

describe('justCompleted (B7.4)', () => {
  function setUp(first?: ListStatus) {
    const status = signal(first);
    const check = justCompleted(status);
    check();
    return { check, change: (next?: ListStatus) => (status.set(next), check()) };
  }

  it('says so when another status becomes Completed, until it is set back', () => {
    const { check, change } = setUp('CURRENT');
    expect(check()).toBe(false);
    expect(change('COMPLETED')).toBe(true);
    check.set(false);
    expect(check()).toBe(false);
  });

  it('keeps saying so while something else of the list changes, and does not start again once it is over', () => {
    const status = signal<ListStatus>('CURRENT');
    const edits = signal(0);
    const check = justCompleted(() => (edits(), status()));
    check();
    status.set('COMPLETED');
    expect(check()).toBe(true);
    edits.set(1); // As when AniList's answer clears "Saving…".
    expect(check()).toBe(true);
    check.set(false);
    edits.set(2);
    expect(check()).toBe(false);
  });

  it('says nothing for a title that is Completed already, nor when its list comes in', () => {
    expect(setUp('COMPLETED').check()).toBe(false);
    expect(setUp().change('COMPLETED')).toBe(false);
  });

  it('says nothing for another status, also after Undo of a Completed', () => {
    const { change } = setUp('CURRENT');
    expect(change('PAUSED')).toBe(false);
    change('COMPLETED');
    expect(change('PAUSED')).toBe(false);
    expect(change('COMPLETED')).toBe(true);
  });
});

describe('heldStatus (B7.4)', () => {
  const held = (status: ListStatus, { pending, sent }: { pending?: ListStatus; sent?: ListStatus } = {}) =>
    heldStatus({ id: 1, status } as ListEntry, {
      statusEdits: () => new Map(pending ? [[1, { pending }]] : []),
      progressEdits: () => new Map(sent ? [[1, { status: sent }]] : []),
    });

  it('is the status AniList holds, also while another one is on its way', () => {
    expect(held('CURRENT')).toBe('CURRENT');
    expect(held('CURRENT', { pending: 'COMPLETED' })).toBe('CURRENT');
    expect(held('CURRENT', { sent: 'COMPLETED' })).toBe('CURRENT');
    expect(held('COMPLETED')).toBe('COMPLETED');
    expect(held('COMPLETED', { sent: 'COMPLETED' })).toBe('COMPLETED');
  });

  it('is the old one from the answer "Completed" that was not asked for, until the app has put it back (4.5)', () => {
    expect(held('COMPLETED', { sent: 'CURRENT' })).toBe('CURRENT');
    expect(held('COMPLETED', { pending: 'CURRENT' })).toBe('CURRENT');
  });
});
