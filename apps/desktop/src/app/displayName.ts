// The name the Overview greets you by. Like the theme, it is a display preference of this
// window, kept in local storage, not workspace data: it is shown and never used to decide
// anything, and it is not who you are to Prodometer.
//
// Every control that shows it reads it through useDisplayName(), so the greeting on the
// Overview and the field in Settings always agree. A name cleared to nothing is kept as
// nothing, so the greeting then has no name; only a name never set falls back to the default.

import { useSyncExternalStore } from 'react';

const KEY = 'prodometer.displayName';
export const DEFAULT_DISPLAY_NAME = 'Ryan';
/** Long enough for any name; keeps the greeting on one line. */
export const DISPLAY_NAME_MAX = 40;

const listeners = new Set<() => void>();
let current: string | null = null;

export function cleanName(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, DISPLAY_NAME_MAX);
}

export function readDisplayName(): string {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === null ? DEFAULT_DISPLAY_NAME : cleanName(value);
  } catch {
    return DEFAULT_DISPLAY_NAME;
  }
}

export function saveDisplayName(value: string): void {
  const name = cleanName(value);
  try {
    if (name === DEFAULT_DISPLAY_NAME) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, name);
  } catch {
    // The name simply does not persist.
  }
  current = name;
  listeners.forEach((listener) => listener());
}

/** Forgets what was read, so the next read goes to storage again. For tests. */
export function forgetDisplayName(): void {
  current = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): string {
  if (current === null) current = readDisplayName();
  return current;
}

/** The name and a setter that cleans and saves it. */
export function useDisplayName(): [string, (name: string) => void] {
  return [useSyncExternalStore(subscribe, snapshot), saveDisplayName];
}

/** "Good morning" from 5:00 to 11:59, "Good afternoon" to 17:59, "Good evening" otherwise. */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 18) return 'Good afternoon';
  return 'Good evening';
}
