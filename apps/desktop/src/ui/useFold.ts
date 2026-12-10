// A list that folds open and closed with motion, such as the projects under Projects in
// the sidebar. The styles do the moving (styles/base.css, "Sub-items under a nav link");
// this keeps the list in the page while it plays its way out, and says which way it is
// going so the styles know what to play.
//
// `motion` is 'opening' or 'closing' while that plays and null otherwise; it is only set by
// `toggle`, so a list that is open when the page loads simply appears. Put `ref` on the
// list: closing waits for every animation in it (its items and its lines) before taking it
// out of the page. With nothing to wait for (the reduce-motion setting, or no Web
// Animations API) it goes at once.

import { useCallback, useEffect, useRef, useState } from 'react';

export type FoldMotion = 'opening' | 'closing' | null;

export function useFold<T extends HTMLElement>(initiallyOpen = true) {
  const [open, setOpen] = useState(initiallyOpen);
  const [motion, setMotion] = useState<FoldMotion>(null);
  const ref = useRef<T>(null);

  const toggle = useCallback(() => {
    setMotion(open ? 'closing' : 'opening');
    setOpen(!open);
  }, [open]);

  useEffect(() => {
    if (motion === null) return;
    const list = ref.current;
    const animations = list && typeof list.getAnimations === 'function' ? list.getAnimations({ subtree: true }) : [];
    if (animations.length === 0) {
      setMotion(null);
      return;
    }
    let current = true;
    // A toggle mid-way cancels these; the next run of this effect takes over.
    void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
      if (current) setMotion(null);
    });
    return () => {
      current = false;
    };
  }, [motion]);

  return { open, motion, toggle, ref, shown: open || motion === 'closing' };
}
