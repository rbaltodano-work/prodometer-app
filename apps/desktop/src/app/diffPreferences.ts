// How diffs are drawn: one column of lines (unified) or the old and new side by side (split),
// and whether changes that only touch spaces and tabs are left out. Like the theme, it is a
// preference of this window, kept in local storage; every diff reads it through
// useDiffPreferences(), so changing it in one place changes it everywhere.

import { useSyncExternalStore } from 'react';

export type DiffLayout = 'unified' | 'split';

export interface DiffPreferences {
  layout: DiffLayout;
  ignoreWhitespace: boolean;
}

const KEY = 'prodometer.diff';
export const DEFAULT_DIFF_PREFERENCES: DiffPreferences = { layout: 'unified', ignoreWhitespace: false };

const listeners = new Set<() => void>();
let current: DiffPreferences | null = null;

export function readDiffPreferences(): DiffPreferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<DiffPreferences>;
    return {
      layout: saved.layout === 'split' ? 'split' : 'unified',
      ignoreWhitespace: saved.ignoreWhitespace === true,
    };
  } catch {
    return DEFAULT_DIFF_PREFERENCES;
  }
}

export function saveDiffPreferences(change: Partial<DiffPreferences>): void {
  const next = { ...(current ?? readDiffPreferences()), ...change };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // The preference simply does not persist.
  }
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): DiffPreferences {
  current ??= readDiffPreferences();
  return current;
}

export function useDiffPreferences(): [DiffPreferences, (change: Partial<DiffPreferences>) => void] {
  return [useSyncExternalStore(subscribe, snapshot, () => DEFAULT_DIFF_PREFERENCES), saveDiffPreferences];
}
