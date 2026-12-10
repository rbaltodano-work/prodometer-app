// The sidebar's order: which page comes where, and the order of the projects under Projects.
//
// Like the Overview's layout (overviewLayout.ts), this is a display preference of this
// window, not workspace data: it holds page names and project ids and nothing else. It is
// kept per workspace under its own local-storage key. Anything it does not name (a project
// created since, a page added in a later version) comes after the ones it does, in the
// order it would have had anyway. Settings stays at the foot of the sidebar and is not in it.

import { useSyncExternalStore } from 'react';
import type { Id } from '../domain/types';

export interface SidebarOrder {
  /** Page segments ('' for Overview), in the order chosen. */
  pages: readonly string[];
  /** Project ids, in the order chosen. */
  projects: readonly Id[];
}

export const DEFAULT_ORDER: SidebarOrder = { pages: [], projects: [] };

const strings = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((item): item is string => typeof item === 'string' && !seen.has(item) && Boolean(seen.add(item)));
};

/** Turns whatever was stored into an order: lists of distinct strings, nothing else. */
export function normalizeOrder(value: unknown): SidebarOrder {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return { pages: strings(record.pages), projects: strings(record.projects) };
}

/**
 * `items` in the order `order` names them; items it does not name follow, in the order
 * they came in. Names in `order` with no item are skipped.
 */
export function arrange<T>(items: readonly T[], order: readonly string[], idOf: (item: T) => string): T[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  return items
    .map((item, index) => ({ item, index, rank: rank.get(idOf(item)) }))
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.index - b.index)
    .map(({ item }) => item);
}

// ---- Storage --------------------------------------------------------------

const keyFor = (workspaceId: Id) => `prodometer.sidebar.v1.${workspaceId}`;
const listeners = new Set<() => void>();
const cache = new Map<Id, SidebarOrder>();

export function readOrder(workspaceId: Id): SidebarOrder {
  const cached = cache.get(workspaceId);
  if (cached) return cached;
  let order = DEFAULT_ORDER;
  try {
    const raw = window.localStorage.getItem(keyFor(workspaceId));
    if (raw) order = normalizeOrder(JSON.parse(raw));
  } catch {
    // Unreadable or unavailable storage: the usual order.
  }
  cache.set(workspaceId, order);
  return order;
}

export function saveOrder(workspaceId: Id, order: SidebarOrder): void {
  const normalized = normalizeOrder(order);
  try {
    if (normalized.pages.length === 0 && normalized.projects.length === 0) window.localStorage.removeItem(keyFor(workspaceId));
    else window.localStorage.setItem(keyFor(workspaceId), JSON.stringify(normalized));
  } catch {
    // The order simply does not persist.
  }
  cache.set(workspaceId, normalized);
  listeners.forEach((listener) => listener());
}

/** Forgets what was read, so the next read goes to storage again. For tests. */
export function forgetOrders(): void {
  cache.clear();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The order for a workspace and a setter that saves it. Before the workspace is known, the usual order. */
export function useSidebarOrder(workspaceId: Id | undefined): [SidebarOrder, (order: SidebarOrder) => void] {
  const order = useSyncExternalStore(subscribe, () => (workspaceId ? readOrder(workspaceId) : DEFAULT_ORDER));
  return [order, (next) => (workspaceId ? saveOrder(workspaceId, next) : undefined)];
}
