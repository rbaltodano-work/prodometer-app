// The line under the current tab. It is one element for the whole row of tabs, placed under
// whichever tab has aria-current="page", so when the current tab changes it slides across
// from the old one to the new one instead of jumping (styles/app.css, "Tabs").
//
// Put it as the last child of the `.tabs` element, which is its offset parent. `active` is
// the current tab's id; a change to it re-measures. It also follows the tabs when their
// sizes change (a count appears, a font loads, the window narrows).
//
// It moves by `transform`, not `left`, so layout motion (ui/layoutMotion.ts) sees no
// change in its place and does not animate it a second time.

import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

interface Place {
  x: number;
  width: number;
}

export function TabIndicator({ active }: { active: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<Place | null>(null);

  useLayoutEffect(() => {
    const list = ref.current?.parentElement;
    if (!list) return;
    const measure = () => {
      const tab = list.querySelector<HTMLElement>('[aria-current="page"]');
      setPlace((old) => {
        if (!tab) return null;
        const next = { x: tab.offsetLeft, width: tab.offsetWidth };
        return old && old.x === next.x && old.width === next.width ? old : next;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    for (const child of list.children) if (child !== ref.current) observer.observe(child);
    return () => observer.disconnect();
  }, [active]);

  // Hidden until it has been placed: it then appears under the tab rather than sliding in
  // from the left edge, since an element that was not drawn has nothing to transition from.
  const style: CSSProperties = place ? { width: place.width, transform: `translateX(${place.x}px)` } : { display: 'none' };
  return <span ref={ref} className="tab-indicator" aria-hidden="true" style={style} />;
}
