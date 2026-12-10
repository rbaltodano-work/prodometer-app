// The order of the stage sections on the Projects page: Active, On hold and so on.
//
// Like the sidebar's order (sidebarOrder.ts), this is a display preference of this window,
// not workspace data: it holds stage names and nothing else, kept per workspace under its own
// local-storage key. The status drop-down in the project form lists the stages in this same
// order, so what the person sees on the Projects page is what they pick from.
//
// Until the person moves a section, the order is PROJECT_STATUSES. A stage the stored order
// does not name (one added in a later version) comes after the ones it does.

import { useSyncExternalStore } from 'react';
import { PROJECT_STATUSES, type Id, type ProjectStatus } from '../domain/types';

/** Every stage, in the order `saved` names them; stages it does not name follow in the usual order. Names that are not stages are ignored. */
export function arrangeStages(saved: unknown): ProjectStatus[] {
  const named = Array.isArray(saved) ? saved.filter((name): name is ProjectStatus => (PROJECT_STATUSES as readonly unknown[]).includes(name)) : [];
  const seen = new Set<ProjectStatus>();
  const first = named.filter((name) => !seen.has(name) && Boolean(seen.add(name)));
  return [...first, ...PROJECT_STATUSES.filter((name) => !seen.has(name))];
}

/**
 * The full order after `moved`, one of the stages shown on the page, was put where it is in
 * `shown` (the new order of the stages that have projects). The stages with no projects are
 * not on the page, so they stay where they were and `moved` goes right before the stage it now
 * sits above, or right after the one it now sits below. That way the drop-down in the project
 * form, which lists every stage, shows the stages on the page in the order they are on it.
 */
export function placeShown(full: readonly ProjectStatus[], shown: readonly ProjectStatus[], moved: ProjectStatus): ProjectStatus[] {
  const at = shown.indexOf(moved);
  if (at < 0 || !full.includes(moved)) return [...full];
  const rest = full.filter((name) => name !== moved);
  const after = shown[at + 1];
  const before = shown[at - 1];
  const index = after !== undefined && rest.includes(after) ? rest.indexOf(after) : before !== undefined && rest.includes(before) ? rest.indexOf(before) + 1 : full.indexOf(moved);
  rest.splice(index, 0, moved);
  return rest;
}

const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((name, index) => name === b[index]);

// ---- Storage --------------------------------------------------------------

const DEFAULT_ORDER: ProjectStatus[] = arrangeStages([]);
const keyFor = (workspaceId: Id) => `prodometer.stages.v1.${workspaceId}`;
const listeners = new Set<() => void>();
const cache = new Map<Id, ProjectStatus[]>();

export function readStageOrder(workspaceId: Id): ProjectStatus[] {
  const cached = cache.get(workspaceId);
  if (cached) return cached;
  let order = DEFAULT_ORDER;
  try {
    const raw = window.localStorage.getItem(keyFor(workspaceId));
    if (raw) order = arrangeStages(JSON.parse(raw));
  } catch {
    // Unreadable or unavailable storage: the usual order.
  }
  cache.set(workspaceId, order);
  return order;
}

export function saveStageOrder(workspaceId: Id, order: readonly ProjectStatus[]): void {
  const arranged = arrangeStages(order);
  try {
    if (sameOrder(arranged, DEFAULT_ORDER)) window.localStorage.removeItem(keyFor(workspaceId));
    else window.localStorage.setItem(keyFor(workspaceId), JSON.stringify(arranged));
  } catch {
    // The order simply does not persist.
  }
  cache.set(workspaceId, arranged);
  listeners.forEach((listener) => listener());
}

/** Forgets what was read, so the next read goes to storage again. For tests. */
export function forgetStageOrders(): void {
  cache.clear();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The stage order for a workspace and a setter that saves it. Before the workspace is known, the usual order. */
export function useStageOrder(workspaceId: Id | undefined): [ProjectStatus[], (order: readonly ProjectStatus[]) => void] {
  const order = useSyncExternalStore(subscribe, () => (workspaceId ? readStageOrder(workspaceId) : DEFAULT_ORDER));
  return [order, (next) => (workspaceId ? saveStageOrder(workspaceId, next) : undefined)];
}
