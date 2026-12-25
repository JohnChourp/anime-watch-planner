import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AlertController, NavController, ToastController } from '@ionic/angular';

import { AuthService } from '../../core/auth/auth.service';
import { AppDataService, DataProblem } from '../../core/data/app-data.service';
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
  exportData(): Promise<void>;
  importData(picker: HTMLInputElement): Promise<void>;
  deleteData(): Promise<void>;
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
  TestBed.overrideProvider(ListService, { useValue: { entries: signal(entries), userId: signal(5) } });
  TestBed.overrideProvider(RuleSettingsService, { useValue: rules });
  const data = {
    retry: vi.fn(),
    export: vi.fn(async () => undefined),
    import: vi.fn(async (_text: string) => undefined),
    deleteAll: vi.fn(async () => undefined),
  };
  const status = signal('signedIn');
  const nav = { navigateRoot: vi.fn(async () => true) };
  const toasts = { create: vi.fn(async (_options: { message: string }) => ({ present: async () => undefined })) };
  TestBed.overrideProvider(AuthService, { useValue: { status } });
  TestBed.overrideProvider(NavController, { useValue: nav });
  TestBed.overrideProvider(ToastController, { useValue: toasts });
  TestBed.overrideProvider(AppDataService, { useValue: data });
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
    data,
    status,
    nav,
    toasts,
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

  it('exports and imports the data on this phone, asking before an import replaces it (B6.1)', async () => {
    const { page, data, parts } = render();
    const text = () => fixture.nativeElement.textContent as string;
    expect(page.textContent).toContain('Data on this phone');
    expect(page.textContent).toContain('Export to a file');
    expect(page.textContent).toContain('Import from a file');

    await parts.exportData();
    expect(data.export).toHaveBeenCalledOnce();

    const picker = { files: [{ size: 40, text: async () => '{"app":"anime-watch-planner"}' }], value: 'x' };
    alertRole = 'cancel';
    await parts.importData(picker as unknown as HTMLInputElement);
    expect(data.import).not.toHaveBeenCalled();
    expect(picker.value).toBe('');

    alertRole = 'destructive';
    await parts.importData({ ...picker } as unknown as HTMLInputElement);
    expect(data.import).toHaveBeenCalledWith('{"app":"anime-watch-planner"}');
    fixture.detectChanges();
    expect(text()).toContain('Imported. What was here before is kept in a copy on this phone.');

    data.import.mockRejectedValueOnce(
      new DataProblem('This file is from another AniList account. Nothing was changed.'),
    );
    await parts.importData({ ...picker } as unknown as HTMLInputElement);
    fixture.detectChanges();
    expect(text()).toContain('another AniList account');

    const big = { files: [{ size: 50 * 1024 * 1024, text: vi.fn() }], value: 'x' };
    await parts.importData(big as unknown as HTMLInputElement);
    fixture.detectChanges();
    expect(big.files[0].text).not.toHaveBeenCalled();
    expect(text()).toContain('not a file exported by Anime Planner');

    data.export.mockRejectedValueOnce(new Error('disk full'));
    await parts.exportData();
    fixture.detectChanges();
    expect(text()).toContain('Could not export on this device. Try again.');
  });

  it('deletes the data on this phone only after a yes, then opens the sign-in screen and says so (6.2)', async () => {
    const { page, parts, data, status, nav, toasts } = render();
    expect(page.textContent).toContain('Delete data on this phone');
    alertRole = 'cancel';
    await parts.deleteData();
    expect(data.deleteAll).not.toHaveBeenCalled();

    alertRole = 'destructive';
    data.deleteAll.mockImplementationOnce(async () => {
      fixture.detectChanges();
      expect(page.textContent).toContain('Deleting your data on this phone…');
      status.set('signedOut');
      return undefined;
    });
    await parts.deleteData();
    expect(nav.navigateRoot).toHaveBeenCalledWith('/home');
    expect(toasts.create.mock.calls[0][0].message).toBe('Your data on this phone was deleted.');
  });

  it('stays on the page when something could not be deleted, and never says it was (6.2)', async () => {
    const { page, parts, data, status, nav, toasts } = render();
    alertRole = 'destructive';
    data.deleteAll.mockRejectedValueOnce(
      new DataProblem('Not everything could be deleted, and you are still signed in.'),
    );
    await parts.deleteData();
    fixture.detectChanges();
    expect(page.textContent).toContain('Not everything could be deleted');
    expect(nav.navigateRoot).not.toHaveBeenCalled();

    data.deleteAll.mockImplementationOnce(async () => {
      status.set('signedOut');
      throw new DataProblem('You are signed out, but the saved list could not be deleted.');
    });
    await parts.deleteData();
    expect(nav.navigateRoot).toHaveBeenCalledOnce();
    expect(toasts.create.mock.calls[0][0].message).toContain('could not be deleted');
  });
});
