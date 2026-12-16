// A project's Overview as an open board. Each block can be picked up anywhere that is not a
// control (a field, a button, a link) and dropped anywhere on the board; it stays there for
// this project (app/projectCanvas.ts). Untouched blocks use the staggered layout and
// move along when the ones above them grow.
//
// Everything a drag does, the keyboard does too: each block has a handle (shown on hover and
// on focus) whose arrow keys move it by one grid step, or five with Shift.

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { CANVAS_GRID, moveBlock, placeBlocks, snap, useCanvas, type BlockSize } from '../../app/projectCanvas';
import type { Id } from '../../domain/types';
import { MOVE_ICON } from '../../ui/icons';

export type CanvasBlock = {
  id: string;
  /** Names the block for its handle: "Move Milestones". */
  label: string;
  content: ReactNode;
};

/** A press on one of these starts no drag, so the control works as it always does. */
const CONTROLS = 'input, textarea, select, button, a, label, summary, [role="button"], [role="slider"], [role="option"], [role="combobox"], [contenteditable="true"], .card, .commit-history';
/** How far the pointer must travel before a press becomes a drag. */
const DRAG_THRESHOLD = 4;
/** Room left under the lowest block, so there is somewhere to drag a block to. */
const HEADROOM = 160;

type Size = { width: number; height: number };
type Drag = { id: string; x: number; y: number };

export function OverviewCanvas({ projectId, blocks }: { projectId: Id; blocks: readonly CanvasBlock[] }) {
  const saved = useCanvas(projectId);
  const board = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<string, HTMLDivElement>());
  const [boardWidth, setBoardWidth] = useState(0);
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [drag, setDrag] = useState<Drag | null>(null);

  const ids = blocks.map((block) => block.id).join(' ');

  const measure = useCallback(() => {
    if (board.current) setBoardWidth((w) => (w === board.current!.clientWidth ? w : board.current!.clientWidth));
    setSizes((current) => {
      let changed = false;
      const next: Record<string, Size> = {};
      for (const [id, el] of items.current) {
        const size = { width: el.offsetWidth, height: el.offsetHeight };
        next[id] = size;
        if (current[id]?.width !== size.width || current[id]?.height !== size.height) changed = true;
      }
      if (Object.keys(current).length !== Object.keys(next).length) changed = true;
      return changed ? next : current;
    });
  }, []);

  // Measured before the first paint, so blocks never show piled in the corner.
  useLayoutEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    if (board.current) observer.observe(board.current);
    for (const el of items.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [measure, ids]);

  const measured: BlockSize[] = blocks.map((block) => ({ id: block.id, width: sizes[block.id]?.width ?? 0, height: sizes[block.id]?.height ?? 0 }));
  const placed = new Map(placeBlocks(measured, saved, boardWidth).map((p) => [p.id, p]));
  const topZ = Math.max(0, ...[...placed.values()].map((p) => p.z));
  const position = (id: string) => (drag?.id === id ? drag : placed.get(id));
  const bottom = Math.max(0, ...[...placed.values()].map((p) => (drag?.id === p.id ? drag.y : p.y) + p.height));

  const clamp = (id: string, x: number, y: number) => {
    const width = sizes[id]?.width ?? 0;
    return { x: Math.max(0, Math.min(x, boardWidth - width)), y: Math.max(0, y) };
  };

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>, id: string) {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    const onHandle = target.closest('.canvas-handle') !== null;
    if (!onHandle && target.closest(CONTROLS)) return;
    const start = placed.get(id);
    if (!start) return;
    const from = { px: event.clientX, py: event.clientY };
    let moved = false;
    let last = { x: start.x, y: start.y };
    const swallow = (e: MouseEvent) => e.stopPropagation();

    const move = (e: PointerEvent) => {
      const dx = e.clientX - from.px;
      const dy = e.clientY - from.py;
      if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!moved) window.getSelection()?.removeAllRanges();
      moved = true;
      e.preventDefault();
      last = clamp(id, start.x + dx, start.y + dy);
      setDrag({ id, ...last });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!moved) return;
      // The press that ends a drag is not also a click on what is under it.
      window.addEventListener('click', swallow, { capture: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      moveBlock(projectId, id, last.x, last.y);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function onHandleKey(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    const step = CANVAS_GRID * (event.shiftKey ? 5 : 1);
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    const at = placed.get(id);
    if (!by || !at) return;
    event.preventDefault();
    const next = clamp(id, snap(at.x) + by[0]!, snap(at.y) + by[1]!);
    moveBlock(projectId, id, next.x, next.y);
  }

  return (
    <div ref={board} className="canvas" data-carrying={drag ? 'true' : undefined} style={{ height: bottom + HEADROOM }}>
      {blocks.map((block) => {
        const at = position(block.id);
        const dragging = drag?.id === block.id;
        return (
          <div
            key={block.id}
            ref={(el) => {
              if (el) items.current.set(block.id, el);
              else items.current.delete(block.id);
            }}
            className="canvas-block"
            data-dragging={dragging ? 'true' : undefined}
            data-empty={at ? undefined : 'true'}
            style={{ transform: `translate(${at?.x ?? 0}px, ${at?.y ?? 0}px)`, zIndex: dragging ? topZ + 2 : (placed.get(block.id)?.z ?? 0) + 1 }}
            onPointerDown={(e) => onPointerDown(e, block.id)}
          >
            <button className="canvas-handle" type="button" aria-label={`Move ${block.label}`} title="Drag to move. Arrow keys move it too; Shift moves further." onKeyDown={(e) => onHandleKey(e, block.id)}>
              <MOVE_ICON aria-hidden="true" />
            </button>
            {block.content}
          </div>
        );
      })}
    </div>
  );
}
