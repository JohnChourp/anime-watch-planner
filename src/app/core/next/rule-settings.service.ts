import { Injectable, computed, inject } from '@angular/core';

import { ListService } from '../list/list.service';

import { AccountFile } from './account-file';
import { DEFAULT_RULE_SETTINGS, type AverageScoreWeight, type RuleSettings } from './rule-settings';

/** Bump when the saved shape changes. */
export const SETTINGS_VERSION = 1;

/** The values the settings page offers (task 5.6, decision Γ); a saved value outside them falls back to the default. */
export const SEQUEL_GAP_CHOICES = [0, 6, 12, 18, 24, 36, 48] as const;
export const LOW_SCORE_CHOICES = [5, 6, 7, 8, 9] as const;
export const MOOD_MONTH_CHOICES = [1, 2, 3, 4, 5, 6] as const;
export const AVERAGE_WEIGHT_CHOICES: readonly AverageScoreWeight[] = ['off', 'low', 'medium'];

const SWITCHES = ['backlogIsPlanning', 'wholeFranchise', 'skipRecaps', 'waitForReleasing'] as const;

/**
 * The user's values for the configurable rules (task 5.6), one file per AniList account on the device
 * (`rule-settings-<userId>.json`, decision Α), with the same safety as deferrals and marks. Without a file, or for a
 * value it does not hold, the operator's defaults apply (G5, decision 5).
 */
@Injectable({ providedIn: 'root' })
export class RuleSettingsService {
  /** Also read and written whole by an export and import (B6.1). */
  readonly file = new AccountFile<Readonly<RuleSettings>>(inject(ListService).userId, {
    stem: 'rule-settings',
    empty: DEFAULT_RULE_SETTINGS,
    parse: parseSettings,
    serialize: (settings) => JSON.stringify({ version: SETTINGS_VERSION, settings }),
  });

  /** The shown list's settings; null until they are read. */
  readonly settings = this.file.value;
  readonly readFailed = this.file.readFailed;
  /** Some value differs from the operator's defaults (decision Δ: the page says "your settings"). */
  readonly custom = computed(() => {
    const settings = this.settings();
    return !!settings && differsFromDefaults(settings);
  });

  update(change: Partial<RuleSettings>): Promise<void> {
    return this.file.write((saved) => ({ ...saved, ...change }));
  }

  reset(): Promise<void> {
    return this.file.write(() => DEFAULT_RULE_SETTINGS);
  }

  retry(): void {
    this.file.retry();
  }
}

export function differsFromDefaults(settings: Readonly<RuleSettings>): boolean {
  return (Object.keys(DEFAULT_RULE_SETTINGS) as (keyof RuleSettings)[]).some(
    (key) => settings[key] !== DEFAULT_RULE_SETTINGS[key],
  );
}

/**
 * A value outside what the page offers falls back to the default and the rest still hold. A file that is not a
 * settings file of this version throws, so it is kept aside.
 */
export function parseSettings(text: string): Readonly<RuleSettings> {
  const value = JSON.parse(text) as { version?: unknown; settings?: Partial<Record<keyof RuleSettings, unknown>> };
  const saved = value?.settings;
  if (value?.version !== SETTINGS_VERSION || !saved || typeof saved !== 'object') {
    throw new Error('Not a rule settings file of this version.');
  }
  const pick = <K extends keyof RuleSettings>(key: K, allowed: readonly unknown[]): RuleSettings[K] =>
    allowed.includes(saved[key]) ? (saved[key] as RuleSettings[K]) : DEFAULT_RULE_SETTINGS[key];
  const settings: RuleSettings = {
    ...DEFAULT_RULE_SETTINGS,
    sequelGapMonths: pick('sequelGapMonths', SEQUEL_GAP_CHOICES),
    lowScoreThreshold: pick('lowScoreThreshold', LOW_SCORE_CHOICES),
    moodMonths: pick('moodMonths', MOOD_MONTH_CHOICES),
    averageScoreWeight: pick('averageScoreWeight', AVERAGE_WEIGHT_CHOICES),
  };
  for (const key of SWITCHES) settings[key] = pick(key, [true, false]);
  return settings;
}
