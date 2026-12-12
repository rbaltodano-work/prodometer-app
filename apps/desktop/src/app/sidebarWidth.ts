// The sidebar's width, and whether it is folded down to its icons.
//
// Its right edge is a handle (App.tsx, .sidebar-handle in base.css). Dragging it resizes the
// sidebar between MIN and MAX; dragging it in past FOLD_AT folds the sidebar to its icons
// (FOLDED wide), and dragging back out unfolds it to where the pointer is. Folding and
// unfolding ease over --duration-normal, even in the middle of a drag; plain resizing follows
// the pointer. The keyboard does the same on the focused handle: ← and → resize by STEP, ← at
// MIN folds, Enter or Space folds or unfolds, Home folds and End goes to MAX. A double-click
// on the handle folds or unfolds too.
//
// The width is --sidebar-width on <html>, which the shell's grid column follows. Like the
// sidebar's order (sidebarOrder.ts) it is a display preference of this window, not workspace
// data, but it is kept once for the app rather than per workspace: it has to be in place
// before the first paint, before the workspace is known (main.tsx).

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/** Folded to its icons. */
export const FOLDED = 64;
export const MIN = 200;
export const MAX = 360;
/** --sidebar-width in tokens.css. */
export const DEFAULT_WIDTH = 232;
/** Dragged (or let go of) left of this, the sidebar folds. */
export const FOLD_AT = 132;
/** One press of ← or →. */
export const STEP = 16;

export interface SidebarWidth {
  /** The width when unfolded, between MIN and MAX. Kept while folded, to unfold to. */
  width: number;
  folded: boolean;
}

export const DEFAULT_SIDEBAR: SidebarWidth = { width: DEFAULT_WIDTH, folded: false };

const KEY = 'prodometer.sidebar-width.v1';

export const clampWidth = (width: number) => Math.min(MAX, Math.max(MIN, Math.round(width)));

/** Turns whatever was stored into a width and a fold: a usable width, and folded only if it says so. */
export function normalizeSidebar(value: unknown): SidebarWidth {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const width = typeof record.width === 'number' && Number.isFinite(record.width) ? clampWidth(record.width) : DEFAULT_WIDTH;
  return { width, folded: record.folded === true };
}

/** How wide the sidebar is drawn. */
export const shownWidth = (state: SidebarWidth) => (state.folded ? FOLDED : state.width);

/** What a key on the focused handle does, or null for a key it does not use. */
export function keyStep(state: SidebarWidth, key: string): SidebarWidth | null {
  switch (key) {
    case 'Enter':
    case ' ':
      return { ...state, folded: !state.folded };
    case 'ArrowRight':
      return state.folded ? { ...state, folded: false } : { ...state, width: clampWidth(state.width + STEP) };
    case 'ArrowLeft':
      if (state.folded) return state;
      return state.width <= MIN ? { ...state, folded: true } : { ...state, width: clampWidth(state.width - STEP) };
    case 'Home':
      return { ...state, folded: true };
    case 'End':
      return { width: MAX, folded: false };
    default:
      return null;
  }
}

/**
 * Where a drag puts the sidebar, with the handle's edge at `x`. Folded, it keeps the width it
 * had when the drag began (`startWidth`), not the widths passed on the way in, to unfold to.
 */
export function dragStep(x: number, startWidth: number): SidebarWidth {
  return x < FOLD_AT ? { width: startWidth, folded: true } : { width: clampWidth(x), folded: false };
}

// ---- Storage --------------------------------------------------------------

export function readSidebar(): SidebarWidth {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? normalizeSidebar(JSON.parse(raw)) : DEFAULT_SIDEBAR;
  } catch {
    // Unreadable or unavailable storage: the usual width.
    return DEFAULT_SIDEBAR;
  }
}

export function saveSidebar(state: SidebarWidth): void {
  const normalized = normalizeSidebar(state);
  try {
    if (normalized.width === DEFAULT_WIDTH && !normalized.folded) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(normalized));
  } catch {
    // The width simply does not persist.
  }
}

// ---- Layout ---------------------------------------------------------------

/** While the edge is dragged: no easing on the width, and the resize cursor everywhere. */
const RESIZING = 'sidebar-resizing';

function setWidth(state: SidebarWidth) {
  document.documentElement.style.setProperty('--sidebar-width', `${shownWidth(state)}px`);
}

/**
 * Puts the remembered width in place at once, without easing to it: on load (main.tsx),
 * before anything is drawn. The width is set with easing off and the style read back, so
 * the change has landed before easing is allowed again.
 */
export function restoreSidebar(state: SidebarWidth = readSidebar()): void {
  const root = document.documentElement;
  const wasResizing = root.classList.contains(RESIZING);
  root.classList.add(RESIZING);
  setWidth(state);
  void getComputedStyle(root).getPropertyValue('--sidebar-width');
  if (!wasResizing) root.classList.remove(RESIZING);
}

/** --duration-normal, the fold's length, in milliseconds (0 under reduced motion). Read once, when a drag starts. */
function foldDuration(): number {
  const ms = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--duration-normal'));
  return Number.isFinite(ms) ? ms : 0;
}

export function useSidebarWidth() {
  const [state, setState] = useState<SidebarWidth>(readSidebar);
  const latest = useRef(state);
  /** Where on the handle it was caught (so the edge does not jump to the pointer), the width before the drag, and the fold's length. */
  const drag = useRef<{ dx: number; startWidth: number; foldMs: number } | null>(null);
  const snapTimer = useRef(0);

  // Into the layout at once; into storage when a drag is over, not on every pointer move.
  const set = (next: SidebarWidth, save = true) => {
    const was = latest.current;
    latest.current = next;
    setState(next);
    // Folding or unfolding eases, even mid-drag: the drag's "follow the pointer" is lifted
    // for as long as the fold takes.
    if (was.folded !== next.folded && drag.current) {
      const root = document.documentElement;
      root.classList.remove(RESIZING);
      window.clearTimeout(snapTimer.current);
      snapTimer.current = window.setTimeout(() => {
        if (drag.current) root.classList.add(RESIZING);
      }, drag.current.foldMs);
    }
    setWidth(next);
    if (save) saveSidebar(next);
  };
  useEffect(() => () => window.clearTimeout(snapTimer.current), []);

  const toggle = () => set({ ...latest.current, folded: !latest.current.folded });

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { dx: shownWidth(latest.current) - event.clientX, startWidth: latest.current.width, foldMs: foldDuration() };
    document.documentElement.classList.add(RESIZING);
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    const next = dragStep(event.clientX + drag.current.dx, drag.current.startWidth);
    const now = latest.current;
    if (next.folded !== now.folded || (!next.folded && next.width !== now.width)) set(next, false);
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    drag.current = null;
    window.clearTimeout(snapTimer.current);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    document.documentElement.classList.remove(RESIZING);
    saveSidebar(latest.current);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = keyStep(latest.current, event.key);
    if (!next) return;
    event.preventDefault();
    set(next);
  };

  const shown = shownWidth(state);
  return {
    folded: state.folded,
    handleProps: {
      role: 'separator' as const,
      tabIndex: 0,
      'aria-orientation': 'vertical' as const,
      'aria-label': 'Sidebar width',
      'aria-description': 'Drag, or use the arrow keys. Enter folds the sidebar to its icons or unfolds it.',
      'aria-valuemin': FOLDED,
      'aria-valuemax': MAX,
      'aria-valuenow': shown,
      'aria-valuetext': state.folded ? 'Folded to icons' : `${shown} pixels`,
      onPointerDown,
      onPointerMove,
      onPointerUp: end,
      onPointerCancel: end,
      onDoubleClick: toggle,
      onKeyDown,
    },
  };
}
