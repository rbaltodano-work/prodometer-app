// Theme preferences: one for the page content and one for the sidebar, each "system"
// (follow the operating system), "light" or "dark". They are linked by default: choosing
// either one chooses both. Unlinked, each is chosen on its own.
//
// The page's choice is data-theme on the root element. The sidebar's is data-sidebar-theme,
// set only while the two are unlinked (linked, the sidebar simply takes the page's colours).
// tokens.css responds to both.
//
// The preferences are one set for the whole window. Every control that shows them reads
// them through useThemes(), so they always agree.

import { useSyncExternalStore } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';

export interface Themes {
  page: ThemeChoice;
  sidebar: ThemeChoice;
  /** Choosing either theme chooses both. */
  linked: boolean;
}

export const DEFAULT_THEMES: Themes = { page: 'system', sidebar: 'system', linked: true };

const PAGE_KEY = 'prodometer.theme';
const SIDEBAR_KEY = 'prodometer.sidebarTheme';
/** Saved only as "false"; absent means linked. */
const LINKED_KEY = 'prodometer.themeLinked';
/** How long the root keeps .theme-fade; matches --duration-theme in tokens.css. */
const FADE_MILLIS = 600;

const listeners = new Set<() => void>();
let current: Themes | null = null;
let fadeTimer: ReturnType<typeof setTimeout> | undefined;

function parse(value: string | null): ThemeChoice {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function readThemes(): Themes {
  try {
    const store = window.localStorage;
    const page = parse(store.getItem(PAGE_KEY));
    const linked = store.getItem(LINKED_KEY) !== 'false';
    return { page, sidebar: linked ? page : parse(store.getItem(SIDEBAR_KEY)), linked };
  } catch {
    return DEFAULT_THEMES;
  }
}

export function applyThemes(themes: Themes): void {
  const root = document.documentElement;
  if (themes.page === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', themes.page);
  if (themes.linked) root.removeAttribute('data-sidebar-theme');
  else root.setAttribute('data-sidebar-theme', themes.sidebar);
}

/** Applies the themes with every colour easing to its new value together. */
function applyWithFade(themes: Themes): void {
  const root = document.documentElement;
  root.classList.add('theme-fade');
  applyThemes(themes);
  clearTimeout(fadeTimer);
  fadeTimer = setTimeout(() => root.classList.remove('theme-fade'), FADE_MILLIS);
}

function store(themes: Themes): void {
  try {
    const store = window.localStorage;
    if (themes.page === 'system') store.removeItem(PAGE_KEY);
    else store.setItem(PAGE_KEY, themes.page);
    if (themes.linked) {
      store.removeItem(LINKED_KEY);
      store.removeItem(SIDEBAR_KEY);
    } else {
      store.setItem(LINKED_KEY, 'false');
      if (themes.sidebar === 'system') store.removeItem(SIDEBAR_KEY);
      else store.setItem(SIDEBAR_KEY, themes.sidebar);
    }
  } catch {
    // The preferences simply do not persist.
  }
}

export function saveThemes(themes: Themes): void {
  // Linked themes are one choice, whichever control made it.
  const next = themes.linked ? { ...themes, sidebar: themes.page } : themes;
  store(next);
  current = next;
  applyWithFade(next);
  listeners.forEach((listener) => listener());
}

function snapshot(): Themes {
  if (current === null) current = readThemes();
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export interface ThemeActions {
  /** Chooses the page's theme, and the sidebar's too while they are linked. */
  setPage: (choice: ThemeChoice) => void;
  /** Chooses the sidebar's theme, and the page's too while they are linked. */
  setSidebar: (choice: ThemeChoice) => void;
  /** Links or unlinks them. Linking makes the sidebar take the page's theme. */
  setLinked: (linked: boolean) => void;
}

const actions: ThemeActions = {
  setPage: (choice) => saveThemes({ ...snapshot(), page: choice, ...(snapshot().linked ? { sidebar: choice } : {}) }),
  setSidebar: (choice) => saveThemes({ ...snapshot(), sidebar: choice, ...(snapshot().linked ? { page: choice } : {}) }),
  setLinked: (linked) => saveThemes({ ...snapshot(), linked }),
};

/** The current preferences and the ways to change them. */
export function useThemes(): [Themes, ThemeActions] {
  return [useSyncExternalStore(subscribe, snapshot), actions];
}
