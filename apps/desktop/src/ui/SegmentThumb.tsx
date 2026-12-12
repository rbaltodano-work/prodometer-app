// The capsule behind a segmented switch's chosen option (ThemeSwitch, Segmented). One
// element for the whole switch, so when the choice changes it slides from behind the old
// option to behind the new one (styles/base.css, .segment-thumb; ui/slidingPlace.ts does
// the measuring).
//
// Put it as the last child of the `.segmented` element. `active` is the chosen value. It
// moves by `transform`, so layout motion (ui/layoutMotion.ts) does not animate it again.

import { useRef, type CSSProperties } from 'react';
import { useSlidingPlace } from './slidingPlace';

export function SegmentThumb({ active }: { active: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const place = useSlidingPlace(ref, '[aria-checked="true"]', active);

  // Hidden until placed, so it appears behind the chosen option rather than sliding in.
  const style: CSSProperties = place
    ? { width: place.width, height: place.height, transform: `translate(${place.x}px, ${place.y}px)` }
    : { display: 'none' };
  return <span ref={ref} className="segment-thumb" aria-hidden="true" style={style} />;
}
