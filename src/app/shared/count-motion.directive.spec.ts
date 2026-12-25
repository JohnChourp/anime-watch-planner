import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CountMotionDirective } from './count-motion.directive';

@Component({ template: '<b [appCountMotion]="count()">{{ count() }}</b>', imports: [CountMotionDirective] })
class HostComponent {
  readonly count = signal(5);
}

describe('CountMotionDirective (B7.4)', () => {
  function setUp() {
    const fixture = TestBed.createComponent(HostComponent);
    const animate = vi.fn();
    fixture.nativeElement.querySelector('b').animate = animate;
    fixture.detectChanges();
    const change = (count: number) => {
      fixture.componentInstance.count.set(count);
      fixture.detectChanges();
      return animate.mock.calls.map(([{ transform }]) => transform[0]);
    };
    return { animate, change };
  }
  afterEach(() => vi.unstubAllGlobals());

  it('does not move the first count, brings a larger one from below and a smaller one from above', () => {
    const { animate, change } = setUp();
    expect(animate).not.toHaveBeenCalled();
    expect(change(5)).toEqual([]);
    expect(change(6)).toEqual(['translateY(60%)']);
    expect(change(4)).toEqual(['translateY(60%)', 'translateY(-60%)']);
  });

  it('moves nothing under "reduce motion"', () => {
    const { change } = setUp();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(change(6)).toEqual([]);
  });
});
