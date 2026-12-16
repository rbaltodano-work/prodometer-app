// The animated background behind a task board (ui/AmbientField.tsx): off, the ASCII field,
// the dot grid, the flowing gradient (ui/flowGradient.ts), the garden behind frosted glass in one
// of its weathers (or following the clock), or one of Window Bloom's other scenes (ui/window-bloom,
// WebGPU; PROTOTYPE). Each board has its own: the workspace's Tasks page, and every
// project's Tasks tab.
//
// Like the sidebar's order (sidebarOrder.ts), this is a display preference of this window,
// not workspace data. One local-storage key holds a choice per board, named by project id
// (or "workspace"), and nothing else. A board with no choice has no background. A second key
// holds each board's custom gradient colors (hex values, nothing else).

import { useCallback, useSyncExternalStore } from 'react';
import type { Id } from '../domain/types';

/** The garden's weathers, as its menu lists them. "dynamic" follows the clock; each other is one of Window Bloom's presets. */
export const GARDEN_VARIANTS = ['dynamic', 'clear', 'golden', 'sunny', 'autumn', 'rainy', 'midnight'] as const;
export type GardenVariant = (typeof GARDEN_VARIANTS)[number];

/** Window Bloom's other scenes (ui/window-bloom/scenes.ts), as their menu lists them. Each follows the page's theme. */
export const BOARD_SCENES = ['underwater', 'terrarium', 'winter', 'print', 'pressed'] as const;
export type BoardScene = (typeof BOARD_SCENES)[number];

/**
 * The gradient's colors, as its menu lists them. Each is a palette in tokens.css
 * (--ambient-gradient-<name>), apart from "custom": the board's own colors, below.
 */
export const GRADIENT_PALETTES = ['dawn', 'lagoon', 'daisy', 'bloom', 'custom'] as const;
export type GradientPalette = (typeof GRADIENT_PALETTES)[number];

/** The gradient is chosen with its colors ("gradient:dawn"), the garden with its weather ("garden:golden"), a scene by name ("scene:winter"). */
export type BoardBackground = 'off' | 'ascii' | 'dots' | `gradient:${GradientPalette}` | `garden:${GardenVariant}` | `scene:${BoardScene}`;

/** The background menu's top level; the gradient's colors, the garden's weathers and the scenes sit in submenus. */
export type BoardBackgroundKind = 'off' | 'ascii' | 'dots' | 'gradient' | 'garden' | 'scene';

export const BOARD_BACKGROUNDS: readonly BoardBackground[] = [
  'off',
  'ascii',
  'dots',
  ...GRADIENT_PALETTES.map((palette) => `gradient:${palette}` as const),
  ...GARDEN_VARIANTS.map((variant) => `garden:${variant}` as const),
  ...BOARD_SCENES.map((scene) => `scene:${scene}` as const),
];

/** What a plain "garden", saved before it had weathers, now means. */
const PLAIN_GARDEN: BoardBackground = 'garden:golden';
/** What a plain "gradient", saved before it had colors, now means. */
const PLAIN_GRADIENT: BoardBackground = 'gradient:dawn';

/** The workspace's own Tasks page; a project's board is named by the project's id. */
export const WORKSPACE_BOARD = 'workspace';

const KEY = 'prodometer.boardBackground.v1';
const listeners = new Set<() => void>();
let cache: Record<string, BoardBackground> | null = null;

const isBackground = (value: unknown): value is BoardBackground => BOARD_BACKGROUNDS.includes(value as BoardBackground);

/** Turns whatever was stored into choices: string keys to known backgrounds, nothing else. */
export function normalizeBackgrounds(value: unknown): Record<string, BoardBackground> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, BoardBackground> = {};
  for (const [board, stored] of Object.entries(value)) {
    const choice = stored === 'garden' ? PLAIN_GARDEN : stored === 'gradient' ? PLAIN_GRADIENT : stored;
    if (isBackground(choice) && choice !== 'off') out[board] = choice;
  }
  return out;
}

function readAll(): Record<string, BoardBackground> {
  if (cache) return cache;
  let all: Record<string, BoardBackground> = {};
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) all = normalizeBackgrounds(JSON.parse(raw));
  } catch {
    // Unreadable or unavailable storage: no backgrounds.
  }
  cache = all;
  return all;
}

export function readBackground(board: Id): BoardBackground {
  return readAll()[board] ?? 'off';
}

export function saveBackground(board: Id, choice: BoardBackground): void {
  const next = { ...readAll() };
  if (choice === 'off') delete next[board];
  else next[board] = choice;
  try {
    if (Object.keys(next).length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // The choice simply does not persist.
  }
  cache = next;
  listeners.forEach((listener) => listener());
}

/** Forgets what was read, so the next read goes to storage again. For tests. */
export function forgetBackgrounds(): void {
  cache = null;
  colorsCache = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One board's background and a setter that saves it. */
export function useBoardBackground(board: Id): [BoardBackground, (choice: BoardBackground) => void] {
  const choice = useSyncExternalStore(subscribe, () => readBackground(board));
  return [choice, (next) => saveBackground(board, next)];
}

// ---- A custom gradient's colors -------------------------------------------

/** How few and how many colors a custom gradient may have. */
export const CUSTOM_COLORS_MIN = 2;
export const CUSTOM_COLORS_MAX = 6;
/** A board's custom colors before any are chosen: Bloom's, so it starts from something. */
export const DEFAULT_CUSTOM_COLORS: readonly string[] = ['#7f8cf0', '#f0d4f5', '#f59ad6', '#f7a35b'];

const COLORS_KEY = 'prodometer.boardGradientColors.v1';
const HEX = /^#[0-9a-f]{6}$/i;
let colorsCache: Record<string, readonly string[]> | null = null;

/** Turns whatever was stored into color lists: "#rrggbb" values, between the least and the most allowed. */
export function normalizeCustomColors(value: unknown): Record<string, readonly string[]> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, readonly string[]> = {};
  for (const [board, stored] of Object.entries(value)) {
    if (!Array.isArray(stored)) continue;
    const colors = stored.filter((c): c is string => typeof c === 'string' && HEX.test(c)).map((c) => c.toLowerCase()).slice(0, CUSTOM_COLORS_MAX);
    if (colors.length >= CUSTOM_COLORS_MIN) out[board] = colors;
  }
  return out;
}

function readAllColors(): Record<string, readonly string[]> {
  if (colorsCache) return colorsCache;
  let all: Record<string, readonly string[]> = {};
  try {
    const raw = window.localStorage.getItem(COLORS_KEY);
    if (raw) all = normalizeCustomColors(JSON.parse(raw));
  } catch {
    // Unreadable or unavailable storage: the starting colors.
  }
  colorsCache = all;
  return all;
}

export function readCustomColors(board: Id): readonly string[] {
  return readAllColors()[board] ?? DEFAULT_CUSTOM_COLORS;
}

export function saveCustomColors(board: Id, colors: readonly string[]): void {
  const next = { ...readAllColors() };
  const clean = normalizeCustomColors({ [board]: colors })[board];
  if (clean) next[board] = clean;
  else delete next[board];
  try {
    if (Object.keys(next).length === 0) window.localStorage.removeItem(COLORS_KEY);
    else window.localStorage.setItem(COLORS_KEY, JSON.stringify(next));
  } catch {
    // The colors simply do not persist.
  }
  colorsCache = next;
  listeners.forEach((listener) => listener());
}

/** One board's custom gradient colors and a setter that saves them. */
export function useCustomColors(board: Id): [readonly string[], (colors: readonly string[]) => void] {
  const colors = useSyncExternalStore(subscribe, () => readCustomColors(board));
  const save = useCallback((next: readonly string[]) => saveCustomColors(board, next), [board]);
  return [colors, save];
}
