// Things carried along with a drag that trail it on springs: the one picked up leads, and
// each thing in it follows a little later and a little softer than the one before, with a
// slight overshoot as it catches up. Used by the stage sections on the Projects page, where
// the heading is carried and its project cards follow.
//
// It works on the carried copy only. The copy is moved by dnd-kit one-to-one with the pointer
// (the drag's `delta`); this lets each item inside it fall behind that by a spring's lag, by
// setting the item's `translate` to (where its spring is) minus (where the copy is). When the
// drag ends the springs are stiffened so every item is back in place before the copy lands.

import { useDndMonitor } from '@dnd-kit/core';
import { useEffect, useRef, type RefObject } from 'react';

/** How the items follow: the first is the stiffest, and each one after it is slacker. */
export interface FollowFeel {
  /** Stiffness of the first item, as an angular frequency in radians a second. */
  omega: number;
  /** Each following item's omega is the one before's divided by 1 + this. */
  slack: number;
  /** Damping ratio: 1 settles without overshoot, lower overshoots and rings. */
  zeta: number;
}

/** A slight lag and a slight bounce. */
export const FOLLOW_FEEL: FollowFeel = { omega: 30, slack: 0.22, zeta: 0.52 };
/** Once the drag ends: quick and without bounce, so the copy lands with everything in place. */
export const SETTLE_FEEL: FollowFeel = { omega: 46, slack: 0, zeta: 1 };

export interface SpringState {
  x: number;
  v: number;
}

/** One step of a damped spring pulling `state.x` toward `target`, in seconds. Steps small enough to stay stable are the caller's job. */
export function springStep(state: SpringState, target: number, omega: number, zeta: number, dt: number): SpringState {
  const acceleration = omega * omega * (target - state.x) - 2 * zeta * omega * state.v;
  const v = state.v + acceleration * dt;
  return { x: state.x + v * dt, v };
}

/** The omega of the item at `index` (0 is the first). */
export function omegaFor(feel: FollowFeel, index: number): number {
  return feel.omega / (1 + feel.slack * index);
}

const STEP = 1 / 120;

/**
 * Lets the items matching `itemSelector` inside `ref` trail the drag. Call it from inside the
 * carried copy, which is rendered within the drag context, so it hears the drag's movement.
 * Does nothing when the person asks for less motion.
 */
export function useElasticFollow(ref: RefObject<HTMLElement | null>, itemSelector: string): void {
  const pointer = useRef({ x: 0, y: 0, fresh: true });
  const ended = useRef(false);

  useDndMonitor({
    onDragMove: (event) => {
      pointer.current.x = event.delta.x;
      pointer.current.y = event.delta.y;
    },
    onDragEnd: () => {
      ended.current = true;
    },
    onDragCancel: () => {
      ended.current = true;
    },
  });

  useEffect(() => {
    const root = ref.current;
    if (!root || typeof requestAnimationFrame !== 'function') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const items = [...root.querySelectorAll<HTMLElement>(itemSelector)];
    const xs: SpringState[] = items.map(() => ({ x: 0, v: 0 }));
    const ys: SpringState[] = items.map(() => ({ x: 0, v: 0 }));
    let last = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const elapsed = Math.min((now - last) / 1000, 1 / 20);
      last = now;
      const { x: px, y: py } = pointer.current;
      const feel = ended.current ? SETTLE_FEEL : FOLLOW_FEEL;
      items.forEach((item, index) => {
        const omega = omegaFor(feel, index);
        let x = xs[index] as SpringState;
        let y = ys[index] as SpringState;
        // The copy starts already some way along (the drag begins a few pixels in): begin there.
        if (pointer.current.fresh) {
          x = { x: px, v: 0 };
          y = { x: py, v: 0 };
        }
        for (let t = 0; t < elapsed; t += STEP) {
          x = springStep(x, px, omega, feel.zeta, Math.min(STEP, elapsed - t));
          y = springStep(y, py, omega, feel.zeta, Math.min(STEP, elapsed - t));
        }
        xs[index] = x;
        ys[index] = y;
        item.style.translate = `${(x.x - px).toFixed(2)}px ${(y.x - py).toFixed(2)}px`;
      });
      pointer.current.fresh = false;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      for (const item of items) item.style.translate = '';
    };
  }, [ref, itemSelector]);
}
