// A list whose items can be put in another order, two ways that do the same thing:
//   - drag an item by its handle (its link or button) with a pointer;
//   - with the keyboard on the handle, Alt+↑ or Alt+↓ moves it one place.
//
// While an item is dragged the list shows the new order as it would be if dropped there, so
// the other items slide out of the way (layout motion, ui/layoutMotion.ts, moves them). The
// carried copy is `renderOverlay`; the item itself stays in the list, faded, where it would
// land. The list does not keep the order: `onReorder` gets the new order of ids and the
// caller saves it and passes the items back in that order.
//
// An item's first element is the row that is carried and measured; anything after it (the
// projects under Projects) moves with the item but is not drawn in the carried copy. With
// `carry="item"` the whole item is carried and measured instead (the stage sections on the
// Projects page).

import { DndContext, DragOverlay, PointerSensor, defaultDropAnimation, useDraggable, useSensor, useSensors, type Announcements, type DragMoveEvent, type DragStartEvent, type DropAnimation } from '@dnd-kit/core';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ComponentPropsWithRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';

/** `ids` with `id` taken out and put back at `index` (counted without it). Unchanged when `id` is not there. */
export function moveTo(ids: readonly string[], id: string, index: number): string[] {
  if (!ids.includes(id)) return [...ids];
  const rest = ids.filter((other) => other !== id);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, id);
  return rest;
}

/** Spread on the element that is pressed to move the item: its link or button. */
export interface ReorderHandle {
  onPointerDown?: (event: ReactPointerEvent) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  'aria-keyshortcuts': string;
  'data-reorder-handle': '';
}

interface ReorderListProps<T> extends Omit<ComponentPropsWithRef<'ul'>, 'children'> {
  items: readonly T[];
  idOf: (item: T) => string;
  /** What the item is called, for what is read out when it moves. */
  nameOf: (item: T) => string;
  /** Gets the new order of every id, and the id of the item that was moved. */
  onReorder: (ids: string[], movedId: string) => void;
  /** The item's contents; put `handle` on its link or button. */
  renderItem: (item: T, handle: ReorderHandle, index: number) => ReactNode;
  /** Attributes for the item's `<li>`. */
  itemProps?: (item: T, index: number) => { className?: string; style?: CSSProperties };
  /** The carried copy: of the item's row, or with `carry="item"` of the whole item. */
  renderOverlay: (item: T) => ReactNode;
  /**
   * What is picked up. "row" (the default) carries the item's first element and the rest of
   * the item follows when it is dropped, as the projects under Projects do. "item" carries the
   * whole item, which is for items that are tall and different heights, such as a section of
   * cards: all of it travels with the pointer, and the others make room by its edge, not by
   * its top, so a tall section does not need dragging half a page before anything moves.
   */
  carry?: 'row' | 'item';
  /** Rows after the items that are not moved, such as "None yet". */
  after?: ReactNode;
}

/** The carried row settles into its place on the same curve and in the same time as a board card. */
function makeDropAnimation(): DropAnimation {
  const style = getComputedStyle(document.documentElement);
  const duration = Number.parseFloat(style.getPropertyValue('--duration-drag'));
  return { ...defaultDropAnimation, duration: Number.isFinite(duration) ? duration : 240, easing: style.getPropertyValue('--ease').trim() || 'ease' };
}

/** The row that is carried: the item's first element. */
const rowOf = (node: HTMLElement) => (node.firstElementChild as HTMLElement | null) ?? node;

/** How far down the page an element is laid out, ignoring transforms and scrolling. */
function layoutTop(el: HTMLElement): number {
  let y = 0;
  for (let node: Element | null = el; node instanceof HTMLElement; node = node.offsetParent) y += node.offsetTop;
  return y;
}

/**
 * A drag that ends over a link would still follow it: dnd-kit stops the click reaching the
 * page's handlers but not the browser's own. This swallows the click that ends a drag.
 */
function swallowNextClick() {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
}

function assignRef<E>(ref: Ref<E> | undefined, value: E | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) (ref as { current: E | null }).current = value;
}

export function ReorderList<T>({ items, idOf, nameOf, onReorder, renderItem, itemProps, renderOverlay, carry = 'row', after, ref, ...listProps }: ReorderListProps<T>) {
  const carryItem = carry === 'item';
  const listRef = useRef<HTMLUListElement | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const dropAnimation = useMemo(makeDropAnimation, []);
  // The order shown while dragging; null otherwise.
  const [preview, setPreview] = useState<string[] | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  // Measured when the drag starts: the order then, where each item's middle would be with the
  // dragged item taken out, and the top and height of what is carried (the row, or the item).
  const start = useRef<{ id: string; order: string[]; middles: Map<string, number>; top: number; height: number } | null>(null);
  // The same as `preview`, for the drop, which may run before the last preview is drawn.
  const previewRef = useRef<string[] | null>(null);
  // After a move from the keyboard, the item whose handle gets focus back.
  const refocus = useRef<string | null>(null);

  const byId = useMemo(() => new Map(items.map((item) => [idOf(item), item])), [items, idOf]);
  const shown = preview ? preview.flatMap((id) => byId.get(id) ?? []) : items;

  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (!id || !listRef.current) return;
    // Moving an element in the page takes focus off it; put it back.
    const row = [...listRef.current.children].find((el) => el instanceof HTMLElement && el.dataset.reorderId === id);
    row?.querySelector<HTMLElement>('[data-reorder-handle]')?.focus();
  }, [items]);

  const announcements: Announcements = {
    onDragStart: ({ active: a }) => `Picked up ${nameOf(byId.get(String(a.id)) as T)}.`,
    onDragOver: () => undefined,
    onDragEnd: () => undefined,
    onDragCancel: ({ active: a }) => `${nameOf(byId.get(String(a.id)) as T)} put back.`,
  };

  function placeMessage(id: string, order: readonly string[]) {
    const item = byId.get(id);
    return item ? `${nameOf(item)} moved to place ${order.indexOf(id) + 1} of ${order.length}.` : '';
  }

  function onDragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    const order = items.map(idOf);
    // Where each item is laid out. Items may be part-way through a slide (layout motion), so
    // positions come from layout, not from what is drawn.
    const boxes = new Map<string, { top: number; height: number; rowTop: number; rowHeight: number }>();
    for (const el of listRef.current?.children ?? []) {
      // An id may be empty (Overview's page segment is '').
      if (!(el instanceof HTMLElement) || el.dataset.reorderId === undefined) continue;
      boxes.set(el.dataset.reorderId, { top: layoutTop(el), height: el.offsetHeight, rowTop: layoutTop(rowOf(el)), rowHeight: rowOf(el).offsetHeight });
    }
    const from = order.indexOf(id);
    const own = boxes.get(id);
    if (!own) return;
    // With the dragged item taken out, the ones after it would sit higher by this much.
    const next = from + 1 < order.length ? boxes.get(order[from + 1]!) : undefined;
    const lift = next ? next.top - own.top : 0;
    const middles = new Map<string, number>();
    order.forEach((other, index) => {
      const box = boxes.get(other);
      if (other !== id && box) middles.set(other, box.top + box.height / 2 - (index > from ? lift : 0));
    });
    start.current = carryItem ? { id, order, middles, top: own.top, height: own.height } : { id, order, middles, top: own.rowTop, height: own.rowHeight };
    previewRef.current = order;
    setActive(id);
    setPreview(order);
  }

  /**
   * What is carried goes before the first item whose middle is below its leading edge: its
   * top edge, or, when a whole item is carried down the list, its bottom edge. Either way an
   * item gives way once the carried one has covered half of it, whatever the heights.
   */
  function onDragMove(event: DragMoveEvent) {
    const begun = start.current;
    if (!begun) return;
    const top = begun.top + event.delta.y;
    const edge = carryItem && event.delta.y > 0 ? top + begun.height : top;
    const others = begun.order.filter((other) => other !== begun.id);
    const index = others.filter((other) => (begun.middles.get(other) ?? Infinity) < edge).length;
    const next = moveTo(begun.order, begun.id, index);
    if (previewRef.current?.join('\n') === next.join('\n')) return;
    previewRef.current = next;
    setPreview(next);
  }

  function finish(dropped: boolean) {
    const begun = start.current;
    const order = previewRef.current;
    start.current = null;
    previewRef.current = null;
    // The carried copy lands where the item is drawn when it is dropped. If the item is still
    // sliding into its place (layout motion, from the last swap), that is not its place yet,
    // and the copy would land short and the item then slide on without it. Let the slide
    // finish first, so the copy lands where the item really goes. The other items carry on.
    if (begun && dropped) {
      for (const el of listRef.current?.children ?? []) {
        if (el instanceof HTMLElement && el.dataset.reorderId === begun.id) el.getAnimations?.().forEach((animation) => animation.finish());
      }
    }
    setActive(null);
    setPreview(null);
    swallowNextClick();
    if (!dropped || !begun || !order || order.join('\n') === begun.order.join('\n')) return;
    onReorder(order, begun.id);
    setMessage(placeMessage(begun.id, order));
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>, id: string) {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    event.stopPropagation();
    const order = items.map(idOf);
    const from = order.indexOf(id);
    const to = from + (event.key === 'ArrowUp' ? -1 : 1);
    const item = byId.get(id);
    if (!item) return;
    if (to < 0 || to >= order.length) {
      setMessage(`${nameOf(item)} is already ${to < 0 ? 'first' : 'last'}.`);
      return;
    }
    const next = moveTo(order, id, to);
    refocus.current = id;
    onReorder(next, id);
    setMessage(placeMessage(id, next));
  }

  const carried = active ? byId.get(active) : undefined;

  return (
    <>
      <DndContext
        sensors={sensors}
        accessibility={{ announcements }}
        measuring={{ draggable: { measure: (node) => (carryItem ? node : rowOf(node)).getBoundingClientRect() } }}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragEnd={() => finish(true)}
        onDragCancel={() => finish(false)}
      >
        <ul
          {...listProps}
          // While an item is carried, so the page can stop the items under the pointer reacting to it.
          data-reordering={active ? '' : undefined}
          ref={(node) => {
            listRef.current = node;
            assignRef(ref, node);
          }}
        >
          {shown.map((item, index) => (
            <ReorderItem key={idOf(item)} id={idOf(item)} {...itemProps?.(item, index)}>
              {(listeners) => renderItem(item, { ...listeners, onKeyDown: (event) => onKeyDown(event, idOf(item)), 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown', 'data-reorder-handle': '' }, index)}
            </ReorderItem>
          ))}
          {after}
        </ul>
        {createPortal(
          <DragOverlay dropAnimation={dropAnimation} className="reorder-overlay">
            {carried ? renderOverlay(carried) : null}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>
      <span className="visually-hidden" aria-live="polite">
        {message}
      </span>
    </>
  );
}

function ReorderItem({ id, className, style, children }: { id: string; className?: string; style?: CSSProperties; children: (listeners: { onPointerDown?: (event: ReactPointerEvent) => void }) => ReactNode }) {
  const drag = useDraggable({ id });
  return (
    <li ref={drag.setNodeRef} className={className} style={style} data-reorder-id={id} data-dragging={drag.isDragging || undefined}>
      {children((drag.listeners ?? {}) as { onPointerDown?: (event: ReactPointerEvent) => void })}
    </li>
  );
}
