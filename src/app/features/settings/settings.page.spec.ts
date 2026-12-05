import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AlertController } from '@ionic/angular';

import { ListService } from '../../core/list/list.service';
import { DEFAULT_RULE_SETTINGS, type RuleSettings } from '../../core/next/rule-settings';
import { RuleSettingsService } from '../../core/next/rule-settings.service';

import { SettingsPage } from './settings.page';

interface PageParts {
  message(): string | null;
  gapLabel(months: number): string;
  setSwitch(key: string, value: boolean, control?: EventTarget | null): Promise<void>;
  setNumber(key: string, value: unknown, control?: EventTarget | null): Promise<void>;
  setWeight(value: unknown, control?: EventTarget | null): Promise<void>;
  resetAll(): Promise<void>;
}

let fixture: ComponentFixture<SettingsPage>;
let alertRole = 'destructive';

function render(entries: unknown[] | null = []) {
  const settings = signal<Readonly<RuleSettings> | null>(DEFAULT_RULE_SETTINGS);
  const rules = {
    settings,
    custom: signal(false),
    readFailed: signal(false),
    retry: vi.fn(),
    update: vi.fn(async (change: Partial<RuleSettings>) =>
      settings.update((s) => ({ ...DEFAULT_RULE_SETTINGS, ...s, ...change })),
    ),
    reset: vi.fn(async () => settings.set(DEFAULT_RULE_SETTINGS)),
  };
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  TestBed.overrideProvider(ListService, { useValue: { entries: signal(entries) } });
  TestBed.overrideProvider(RuleSettingsService, { useValue: rules });
  TestBed.overrideProvider(AlertController, {
    useValue: {
      create: async () => ({ present: async () => undefined, onDidDismiss: async () => ({ role: alertRole }) }),
    },
  });
  fixture = TestBed.createComponent(SettingsPage);
  fixture.detectChanges();
  return {
    page: fixture.nativeElement as HTMLElement,
    rules,
    parts: fixture.componentInstance as unknown as PageParts,
  };
}

describe('SettingsPage', () => {
  it("shows every configurable rule with the operator's default under it", () => {
    const { page } = render();
    const text = page.textContent ?? '';
    for (const line of [
      'Watching at episode 0 is a backlog',
      'Watch a franchise whole, in order',
      'Wait before the next season',
      'Default: 2 years.',
      'Low score: at or below',
      'Default: 7.',
      'Your current mood: the last',
      'Default: 3 months.',
      "AniList users' average score",
      'Default: Low.',
      'Leave out recaps and filler',
      'Wait for a season that is still airing',
    ]) {
      expect(text).toContain(line);
    }
    expect(page.querySelectorAll('ion-toggle').length).toBe(4);
    expect(page.querySelectorAll('ion-select').length).toBe(3);
  });

  it('saves each change at once', async () => {
    const { rules, parts } = render();
    await parts.setSwitch('skipRecaps', false);
    await parts.setNumber('sequelGapMonths', '12');
    await parts.setWeight('off');
    await parts.setWeight('high'); // not offered: nothing saved
    expect(rules.update.mock.calls).toEqual([
      [{ skipRecaps: false }],
      [{ sequelGapMonths: 12 }],
      [{ averageScoreWeight: 'off' }],
    ]);
    expect(rules.settings()).toEqual({
      ...DEFAULT_RULE_SETTINGS,
      skipRecaps: false,
      sequelGapMonths: 12,
      averageScoreWeight: 'off',
    });
  });

  it('puts the defaults back only after the in-app confirm', async () => {
    const { rules, parts } = render();
    alertRole = 'cancel';
    await parts.resetAll();
    expect(rules.reset).not.toHaveBeenCalled();
    alertRole = 'destructive';
    await parts.resetAll();
    expect(rules.reset).toHaveBeenCalled();
  });

  it('says when a change cannot be saved', async () => {
    const { rules, parts } = render();
    rules.update.mockRejectedValueOnce(new Error('Disk full'));
    await parts.setSwitch('wholeFranchise', false);
    expect(parts.message()).toBe('Could not save on this device. Try again.');
  });

  it('puts the saved value back on a control whose change was not saved (review of #20)', async () => {
    const { rules, parts } = render();
    rules.update.mockRejectedValue(new Error('Disk full'));
    const toggle = { checked: false } as unknown as EventTarget;
    await parts.setSwitch('wholeFranchise', false, toggle);
    expect(toggle).toEqual({ checked: true });
    const select = { value: 6 } as unknown as EventTarget;
    await parts.setNumber('sequelGapMonths', 6, select);
    expect(select).toEqual({ value: 24 });
    const segment = { value: 'off' } as unknown as EventTarget;
    await parts.setWeight('off', segment);
    expect(segment).toEqual({ value: 'low' });
    expect(rules.settings()).toEqual(DEFAULT_RULE_SETTINGS);
  });

  it('never saves a number the page does not offer (review of #20)', async () => {
    const { rules, parts } = render();
    const select = { value: undefined } as unknown as EventTarget;
    await parts.setNumber('sequelGapMonths', undefined, select);
    await parts.setNumber('lowScoreThreshold', 10);
    await parts.setNumber('moodMonths', '');
    expect(rules.update).not.toHaveBeenCalled();
    expect(select).toEqual({ value: 24 });
  });

  it('locks the rules while the saved file cannot be read (review of #20)', () => {
    const { page, rules } = render();
    rules.readFailed.set(true);
    fixture.detectChanges();
    expect(page.textContent).toContain('cannot be changed');
    const controls = [...page.querySelectorAll('ion-toggle, ion-select, ion-segment')];
    expect(controls.length).toBe(8);
    expect(controls.every((control) => (control as unknown as { disabled: boolean }).disabled)).toBe(true);
  });

  it('says it is reading the rules until they are read (review of #20)', () => {
    const { page, rules } = render();
    rules.settings.set(null);
    fixture.detectChanges();
    expect(page.textContent).toContain('Reading your rules');
    expect(page.querySelector('ion-toggle')).toBeNull();
  });

  it('asks to load the list first, since the rules are saved with the account', () => {
    const { page } = render(null);
    expect(page.textContent).toContain('Load your list on the List page first');
    expect(page.querySelector('ion-toggle')).toBeNull();
  });

  it('names the waiting time in months or years', () => {
    const { parts } = render();
    expect([0, 6, 12, 18, 24, 36].map((m) => parts.gapLabel(m))).toEqual([
      'Off',
      '6 months',
      '1 year',
      '18 months',
      '2 years',
      '3 years',
    ]);
  });
});
