// Where a sliding marker should sit: over the chosen child of its parent. Used by the line
// under the current tab (TabIndicator) and the capsule behind a switch's chosen option
// (SegmentThumb). The marker is one element for the whole row, so when the choice changes
// it slides from the old one to the new one instead of jumping.
//
// The marker must be a child of the row, which must be its offset parent. `selector` finds
// the chosen child; `active` names the choice, and a change to it re-measures. It also
// follows the children when their sizes change (a count appears, a font loads, the window
// narrows).

import { useLayoutEffect, useState, type RefObject } from 'react';

export interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function useSlidingPlace(marker: RefObject<HTMLElement | null>, selector: string, active: string): Place | null {
  const [place, setPlace] = useState<Place | null>(null);

  useLayoutEffect(() => {
    const row = marker.current?.parentElement;
    if (!row) return;
    const measure = () => {
      const chosen = row.querySelector<HTMLElement>(selector);
      setPlace((old) => {
        if (!chosen) return null;
        const next = { x: chosen.offsetLeft, y: chosen.offsetTop, width: chosen.offsetWidth, height: chosen.offsetHeight };
        return old && old.x === next.x && old.y === next.y && old.width === next.width && old.height === next.height ? old : next;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    for (const child of row.children) if (child !== marker.current) observer.observe(child);
    return () => observer.disconnect();
  }, [marker, selector, active]);

  return place;
}
