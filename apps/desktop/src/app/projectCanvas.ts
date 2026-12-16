// Where each block sits on a project's Overview, which is an open board: the blocks (About,
// Report, Up next, Milestones, Recent commits, Cost) can be dragged anywhere on it.
//
// Like the board background (boardBackground.ts), this is a display preference of this
// window, not workspace data. One local-storage key holds, per project id, the blocks that
// have been moved: their left and top edges in pixels from the board's corner, and a stacking
// number (the last one moved sits on top). A block never moved has no entry and is placed by
// `placeBlocks` in the default staggered layout. Nothing else is stored.

import { useSyncExternalStore } from 'react';
import type { Id } from '../domain/types';

export type CanvasPosition = { x: number; y: number; z: number };
export type CanvasPositions = Readonly<Record<string, CanvasPosition>>;

/** Positions snap to this many pixels, so blocks line up when dropped near each other. */
export const CANVAS_GRID = 8;
/** Horizontal clearance. Matches --space-10 in the canvas width rules. */
const COLUMN_GAP = 40;
const ROW_GAP = 48;
const STACK_GAP = 32;
const STAGGER = [0, 56, 24, 32, 8];

const KEY = 'prodometer.projectCanvas.v1';
const listeners = new Set<() => void>();
const EMPTY: CanvasPositions = Object.freeze({});
let cache: Record<string, CanvasPositions> | null = null;

const isCoordinate = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 100_000;

/** Turns whatever was stored into positions: finite, non-negative numbers, nothing else. */
export function normalizeCanvases(value: unknown): Record<string, CanvasPositions> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, CanvasPositions> = {};
  for (const [project, blocks] of Object.entries(value)) {
    if (typeof blocks !== 'object' || blocks === null || Array.isArray(blocks)) continue;
    const kept: Record<string, CanvasPosition> = {};
    for (const [block, stored] of Object.entries(blocks as Record<string, unknown>)) {
      if (typeof stored !== 'object' || stored === null) continue;
      const { x, y, z } = stored as Record<string, unknown>;
      if (isCoordinate(x) && isCoordinate(y)) kept[block] = { x, y, z: isCoordinate(z) ? Math.floor(z) : 0 };
    }
    if (Object.keys(kept).length > 0) out[project] = kept;
  }
  return out;
}

function readAll(): Record<string, CanvasPositions> {
  if (cache) return cache;
  let all: Record<string, CanvasPositions> = {};
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) all = normalizeCanvases(JSON.parse(raw));
  } catch {
    // Use the default layout if storage is unreadable or unavailable.
  }
  cache = all;
  return all;
}

function writeAll(next: Record<string, CanvasPositions>): void {
  try {
    if (Object.keys(next).length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // The layout simply does not persist.
  }
  cache = next;
  listeners.forEach((listener) => listener());
}

export function readCanvas(project: Id): CanvasPositions {
  return readAll()[project] ?? EMPTY;
}

/** Puts one block at (x, y), snapped to the grid, on top of the others. */
export function moveBlock(project: Id, block: string, x: number, y: number): void {
  const current = readCanvas(project);
  const top = Object.values(current).reduce((max, p) => Math.max(max, p.z), 0);
  const z = current[block]?.z === top && top > 0 ? top : top + 1;
  writeAll({ ...readAll(), [project]: { ...current, [block]: { x: snap(x), y: snap(y), z } } });
}

/** Restores the default layout for this project. */
export function resetCanvas(project: Id): void {
  const next = { ...readAll() };
  delete next[project];
  writeAll(next);
}

/** Forgets what was read, so the next read goes to storage again. For tests. */
export function forgetCanvases(): void {
  cache = null;
}

export const snap = (value: number) => Math.max(0, Math.round(value / CANVAS_GRID) * CANVAS_GRID);

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One project's moved blocks. */
export function useCanvas(project: Id): CanvasPositions {
  return useSyncExternalStore(subscribe, () => readCanvas(project));
}

// ---- Placing the blocks -------------------------------------------------------

export type BlockSize = { id: string; width: number; height: number };
export type Placed = { id: string; x: number; y: number; width: number; height: number; z: number };

/**
 * Where every block goes on a board `boardWidth` wide. A moved block stays where it was put,
 * kept inside the board's width. Untouched blocks use the highest available spot with room
 * around it. When columns fit side by side, offsets stagger the cards vertically.
 */
export function placeBlocks(blocks: readonly BlockSize[], saved: CanvasPositions, boardWidth: number): Placed[] {
  const shown = blocks.filter((block) => block.height > 0);
  const placed: Placed[] = [];
  const clampX = (x: number, width: number) => Math.max(0, Math.min(x, boardWidth - width));
  const staggered = shown.length > 1 && 2 * Math.max(...shown.map((block) => block.width)) + COLUMN_GAP <= boardWidth;
  const verticalGap = staggered ? ROW_GAP : STACK_GAP;

  for (const block of shown) {
    const at = saved[block.id];
    if (at) placed.push({ ...block, x: clampX(at.x, block.width), y: at.y, z: at.z });
  }

  for (const [index, block] of shown.entries()) {
    if (saved[block.id]) continue;
    const offset = staggered ? (STAGGER[index % STAGGER.length] ?? 0) : 0;
    // Candidate left edges: the board's edge and just right of every block already placed.
    const xs = [0, ...placed.map((p) => p.x + p.width + COLUMN_GAP)].filter((x) => x === 0 || x + block.width <= boardWidth);
    let best: { x: number; y: number } | null = null;
    for (const x of xs) {
      // Drop the block down from the top until nothing placed overlaps it.
      let y = offset;
      for (;;) {
        const hit = placed.find((p) => x < p.x + p.width + COLUMN_GAP && p.x < x + block.width + COLUMN_GAP && y < p.y + p.height + verticalGap && p.y < y + block.height + verticalGap);
        if (!hit) break;
        y = hit.y + hit.height + verticalGap + offset;
      }
      if (!best || y < best.y || (y === best.y && x < best.x)) best = { x, y };
    }
    const spot = best ?? { x: 0, y: 0 };
    placed.push({ ...block, x: clampX(spot.x, block.width), y: spot.y, z: 0 });
  }

  // Keep the order the blocks were given, which is also the reading and Tab order.
  return shown.map((block) => placed.find((p) => p.id === block.id)!);
}
