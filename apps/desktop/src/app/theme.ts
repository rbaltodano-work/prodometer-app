// Theme preference. "system" follows the operating system; the other two force a theme
// by setting data-theme on the root element, which tokens.css responds to.
//
// The preference is one value for the whole window. Every control that shows it reads it
// through useTheme(), so the sidebar switch and the Settings switch always agree.

import { useSyncExternalStore } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';

const KEY = 'prodometer.theme';
/** How long the root keeps .theme-fade; matches --duration-theme in tokens.css. */
const FADE_MILLIS = 600;

const listeners = new Set<() => void>();
let current: ThemeChoice | null = null;
let fadeTimer: ReturnType<typeof setTimeout> | undefined;

export function readTheme(): ThemeChoice {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}

/** Applies the choice with every colour easing to its new value together. */
function applyWithFade(choice: ThemeChoice): void {
  const root = document.documentElement;
  root.classList.add('theme-fade');
  applyTheme(choice);
  clearTimeout(fadeTimer);
  fadeTimer = setTimeout(() => root.classList.remove('theme-fade'), FADE_MILLIS);
}

export function saveTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, choice);
  } catch {
    // The preference simply does not persist.
  }
  current = choice;
  applyWithFade(choice);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): ThemeChoice {
  if (current === null) current = readTheme();
  return current;
}

/** The current preference and a setter that saves and applies it. */
export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  return [useSyncExternalStore(subscribe, snapshot), saveTheme];
}
