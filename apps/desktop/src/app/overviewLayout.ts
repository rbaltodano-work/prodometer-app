// The Overview's layout: which sections it shows, in what order, and how wide.
//
// This is a display preference of this window, like the theme, not workspace data: it
// holds section names and nothing else. It is kept per workspace, so a sample workspace
// can look different from a real one, under its own local-storage key. A section added
// in a later version appears at the end, shown, until the person moves or hides it.

import { useSyncExternalStore } from 'react';
import type { Id } from '../domain/types';

export const OVERVIEW_WIDGETS = ['projects', 'due', 'inbox', 'agents', 'activity', 'value'] as const;
export type OverviewWidgetId = (typeof OVERVIEW_WIDGETS)[number];

export type WidgetSize = 'full' | 'half';

export interface WidgetPlacement {
  id: OverviewWidgetId;
  size: WidgetSize;
  hidden: boolean;
}

export type OverviewLayout = readonly WidgetPlacement[];

export const DEFAULT_LAYOUT: OverviewLayout = [
  { id: 'projects', size: 'full', hidden: false },
  { id: 'due', size: 'full', hidden: false },
  { id: 'inbox', size: 'half', hidden: false },
  { id: 'agents', size: 'half', hidden: false },
  { id: 'activity', size: 'full', hidden: false },
  { id: 'value', size: 'full', hidden: false },
];

const isWidgetId = (value: unknown): value is OverviewWidgetId => typeof value === 'string' && (OVERVIEW_WIDGETS as readonly string[]).includes(value);

/**
 * Turns whatever was stored into a layout that names every section exactly once.
 * Unknown names and repeats are dropped; sections missing from it are added at the end
 * with their default size, shown.
 */
export function normalizeLayout(value: unknown): OverviewLayout {
  const seen = new Set<OverviewWidgetId>();
  const layout: WidgetPlacement[] = [];
  for (const item of Array.isArray(value) ? (value as unknown[]) : []) {
    if (typeof item !== 'object' || item === null) continue;
    const { id, size, hidden } = item as Record<string, unknown>;
    if (!isWidgetId(id) || seen.has(id)) continue;
    seen.add(id);
    layout.push({ id, size: size === 'half' ? 'half' : 'full', hidden: hidden === true });
  }
  for (const placement of DEFAULT_LAYOUT) if (!seen.has(placement.id)) layout.push({ ...placement });
  return layout;
}

/**
 * Moves a section one place earlier (-1) or later (+1) among the sections that are
 * shown, so that every press visibly moves it. At either end it stays where it is.
 */
export function moveWidget(layout: OverviewLayout, id: OverviewWidgetId, by: -1 | 1): OverviewLayout {
  const from = layout.findIndex((item) => item.id === id);
  if (from < 0) return layout;
  let to = from + by;
  while (to >= 0 && to < layout.length && layout[to]?.hidden) to += by;
  if (to < 0 || to >= layout.length) return layout;
  const next = [...layout];
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return next;
}

export function setWidget(layout: OverviewLayout, id: OverviewWidgetId, change: Partial<Omit<WidgetPlacement, 'id'>>): OverviewLayout {
  return layout.map((item) => (item.id === id ? { ...item, ...change } : item));
}

/** Whether the section can move that way: there is a shown section beyond it. */
export function canMove(layout: OverviewLayout, id: OverviewWidgetId, by: -1 | 1): boolean {
  return moveWidget(layout, id, by) !== layout;
}

// ---- Storage --------------------------------------------------------------

const keyFor = (workspaceId: Id) => `prodometer.overview.v1.${workspaceId}`;
const listeners = new Set<() => void>();
const cache = new Map<Id, OverviewLayout>();

export function readLayout(workspaceId: Id): OverviewLayout {
  const cached = cache.get(workspaceId);
  if (cached) return cached;
  let stored: unknown = null;
  try {
    const raw = window.localStorage.getItem(keyFor(workspaceId));
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    // Unreadable or unavailable storage: the default layout.
  }
  const layout = stored === null ? DEFAULT_LAYOUT : normalizeLayout(stored);
  cache.set(workspaceId, layout);
  return layout;
}

export function saveLayout(workspaceId: Id, layout: OverviewLayout): void {
  const normalized = normalizeLayout(layout);
  try {
    if (sameLayout(normalized, DEFAULT_LAYOUT)) window.localStorage.removeItem(keyFor(workspaceId));
    else window.localStorage.setItem(keyFor(workspaceId), JSON.stringify(normalized));
  } catch {
    // The layout simply does not persist.
  }
  cache.set(workspaceId, normalized);
  listeners.forEach((listener) => listener());
}

export function sameLayout(a: OverviewLayout, b: OverviewLayout): boolean {
  return a.length === b.length && a.every((item, index) => {
    const other = b[index];
    return other !== undefined && other.id === item.id && other.size === item.size && other.hidden === item.hidden;
  });
}

/** Forgets what was read, so the next read goes to storage again. For tests. */
export function forgetLayouts(): void {
  cache.clear();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The layout for a workspace and a setter that saves it. Before the workspace is known, the default. */
export function useOverviewLayout(workspaceId: Id | undefined): [OverviewLayout, (layout: OverviewLayout) => void] {
  const layout = useSyncExternalStore(subscribe, () => (workspaceId ? readLayout(workspaceId) : DEFAULT_LAYOUT));
  return [layout, (next) => (workspaceId ? saveLayout(workspaceId, next) : undefined)];
}
