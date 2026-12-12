// Mouse-wheel scrolling that glides instead of jumping a notch at a time. Each notch moves
// a target; the scroll position eases toward it, so quick notches add up into one smooth
// movement. Trackpads, which already send many small, smooth steps, are left to the
// browser, as are Ctrl+wheel (zoom), Shift+wheel and sideways scrolling, and any wheel event
// something else has already handled. Does nothing when the person asks for less motion
// (--duration-scroll is 0 then).
//
// Keyboard and programmatic scrolling are smoothed in CSS (`scroll-behavior` in base.css).

/** Enough of a WheelEvent to tell a mouse wheel from a trackpad. */
export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/**
 * Whether the event comes from a wheel that scrolls in notches. Line and page modes are
 * always notched. In pixel mode a notch arrives as one large, whole, purely vertical step
 * (100px on Windows); a trackpad sends small or fractional steps, often with some sideways
 * movement.
 */
export function isNotchedWheel(event: WheelLike): boolean {
  if (event.ctrlKey || event.shiftKey || event.deltaX !== 0 || event.deltaY === 0) return false;
  if (event.deltaMode !== 0) return true;
  return Math.abs(event.deltaY) >= 50 && Number.isInteger(event.deltaY);
}

/** The event's vertical distance in pixels. */
export function wheelPixels(event: WheelLike, lineHeight: number, pageHeight: number): number {
  if (event.deltaMode === 1) return event.deltaY * lineHeight;
  if (event.deltaMode === 2) return event.deltaY * pageHeight;
  return event.deltaY;
}

/**
 * Where the scroll position is after `dt` milliseconds of easing from `position` toward
 * `target`. It closes the same share of the remaining distance in each equal slice of time,
 * so it starts briskly and lands softly whatever the frame rate, and is within about 2% of
 * the target after `duration`.
 */
export function easeToward(position: number, target: number, dt: number, duration: number): number {
  if (duration <= 0) return target;
  const next = position + (target - position) * (1 - Math.exp((-4 * dt) / duration));
  return Math.abs(target - next) < 0.5 ? target : next;
}

/** `value` kept within 0 and `max`. */
export function clampScroll(value: number, max: number): number {
  return Math.min(Math.max(value, 0), Math.max(max, 0));
}

function scrollsVertically(element: Element): boolean {
  const { overflowY } = getComputedStyle(element);
  return (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') && element.scrollHeight > element.clientHeight;
}

/**
 * The element the wheel should scroll: the nearest one around `start` that scrolls
 * vertically and has room left in the wheel's direction. Null when there is none, or when a
 * full scroller in the way keeps the scroll to itself (overscroll-behavior), which the
 * browser would honour too.
 */
function scrollerFor(start: Element | null, direction: number): HTMLElement | null {
  for (let element = start; element && element !== document.documentElement; element = element.parentElement) {
    if (!(element instanceof HTMLElement) || !scrollsVertically(element)) continue;
    const max = element.scrollHeight - element.clientHeight;
    const room = direction > 0 ? max - element.scrollTop : element.scrollTop;
    if (room > 0.5) return element;
    if (getComputedStyle(element).overscrollBehaviorY !== 'auto') return null;
  }
  return null;
}

function durationMillis(): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--duration-scroll').trim();
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return 0;
  return value.endsWith('ms') ? number : value.endsWith('s') ? number * 1000 : number;
}

interface Glide {
  element: HTMLElement;
  position: number;
  target: number;
  /** Where this glide last put the element, to notice anything else moving it. */
  written: number;
  frame: number;
  time: number;
}

/** Starts smoothing mouse-wheel scrolling across the window. Returns a function that stops it. */
export function installSmoothWheel(): () => void {
  let glide: Glide | null = null;

  const stop = () => {
    if (glide) cancelAnimationFrame(glide.frame);
    glide = null;
  };

  const tick = (time: number) => {
    if (!glide) return;
    const { element } = glide;
    // Something else scrolled it (a scroll bar, the keyboard, a jump to a section): let that win.
    if (!element.isConnected || Math.abs(element.scrollTop - glide.written) > 1) return stop();
    // A frame's time can be a little before the wheel event that asked for it; a long gap
    // (a busy or hidden window) is taken as one ordinary frame rather than a jump.
    const dt = Math.min(Math.max(time - glide.time, 0), 64);
    glide.time = time;
    glide.position = easeToward(glide.position, glide.target, dt, durationMillis());
    element.scrollTo({ top: glide.position, behavior: 'instant' });
    glide.written = element.scrollTop;
    // Stopped short at an edge the target was beyond, or arrived.
    if (glide.position === glide.target || Math.abs(glide.written - glide.position) > 1) return stop();
    glide.frame = requestAnimationFrame(tick);
  };

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || !isNotchedWheel(event)) return;
    const duration = durationMillis();
    if (duration <= 0) return;
    const start = event.target instanceof Element ? event.target : null;
    const element = scrollerFor(start, Math.sign(event.deltaY));
    if (!element) return;
    event.preventDefault();

    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight) || 16;
    const distance = wheelPixels(event, lineHeight, element.clientHeight * 0.9);
    const max = element.scrollHeight - element.clientHeight;

    // Another notch the same way while gliding adds to where it was going; anything else starts afresh.
    const continuing = glide && glide.element === element && Math.sign(glide.target - glide.position) === Math.sign(distance);
    if (glide && continuing) {
      glide.target = clampScroll(glide.target + distance, max);
      return;
    }
    stop();
    const now = performance.now();
    glide = {
      element,
      position: element.scrollTop,
      target: clampScroll(element.scrollTop + distance, max),
      written: element.scrollTop,
      frame: 0,
      time: now,
    };
    glide.frame = requestAnimationFrame(tick);
  };

  // Bubbling on the window, so anything inside that handles the wheel itself goes first.
  window.addEventListener('wheel', onWheel, { passive: false });
  return () => {
    window.removeEventListener('wheel', onWheel);
    stop();
  };
}
