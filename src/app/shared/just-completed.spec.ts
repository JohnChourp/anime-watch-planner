import { signal } from '@angular/core';

import type { ListStatus } from '../core/list/anilist-list';

import { justCompleted } from './just-completed';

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
