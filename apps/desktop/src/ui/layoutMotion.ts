// Layout motion: when something changes the layout of the app, whatever it moves glides to
// its new place instead of jumping. A filter narrows a list, a dropdown changes what a section
// shows, a note or an error appears, a row arrives or leaves, a figure gets longer:
//
//   - children that moved slide from where they were drawn to where they now are;
//   - a container whose height changed grows or shrinks to it, carrying what follows it;
//   - new children fade and rise in; removed ones fade out where they were.
//
// It works from the DOM, not from React. One MutationObserver sees every commit, whatever
// caused it (a click, a dropdown, data arriving, a timer), so no component has to opt in.
// The containers it looks after are the app's layout classes (CONTAINERS) and any element
// with a `data-layout` attribute. Inside an element with data-layout="none" it does nothing;
// the board sets that while it moves its own cards during and after a drag.
//
// How it measures: a child's place is kept relative to its container and read from offset
// positions, which ignore transforms, so a move in progress never skews a measurement.
// Moves are played on the `translate` property with composite "add": a move interrupted by
// another carries on from wherever it was, and the entrances and presses in base.css (which
// also use `translate` and `scale`) still play on top. Durations and the curve are the motion
// tokens; under the system's reduce-motion setting they are 0 and nothing moves.
//
// When containers are nested, the innermost one that changed animates its height and the
// outer ones follow it through ordinary layout, frame by frame. Outer containers are measured
// after inner ones have started, so the same change is never animated twice.

const CONTAINERS = [
  // Pages and their parts
  '.page-header',
  '.page-body',
  '.actions',
  '.toolbar',
  '.stack',
  '.columns-2',
  '.detail',
  '.detail-main',
  '.detail-side',
  '.empty-page',
  // Cards, sections and panels
  '.widget-grid',
  '.widget',
  '.widget-header',
  '.widget-body',
  '.section',
  '.section-header',
  '.section-body',
  '.panel',
  '.note',
  '.figures',
  '.facts',
  // Lists and rows
  '.rows',
  '.row',
  '.row-main',
  '.row-meta',
  '.plain-list',
  '.due-cards',
  '.project-cards',
  '.project-card',
  // Stage sections on the Projects page, which slide aside as one is dragged
  '.stage-list',
  '.table tbody',
  // Forms
  '.form',
  '.form-row',
  '.form-actions',
  '.field',
  '.inline-form',
  // Dialogs
  '.dialog-header',
  '.dialog-body',
  '.tabs',
  // Board
  '.board',
  '.column',
  '.column-cards',
  '.card',
  '.card-badges',
  '.card-foot',
  // Sidebar
  '.sidebar',
  '.nav',
  '.workspace-row',
  '[data-layout]',
].join(', ');

const OFF = '[data-layout="none"]';
const GHOST = 'data-layout-ghost';
/** Smaller differences than this, in CSS pixels, are rounding, not movement. */
const EPSILON = 0.5;
/** How far a new child rises as it fades in. */
const RISE = 6;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Motion {
  move: number;
  enter: number;
  exit: number;
  ease: string;
  easeBack: string;
}

interface Growth {
  from: number;
  to: number;
  animation: Animation;
}

interface Leaving {
  node: HTMLElement;
  container: HTMLElement;
  next: Node | null;
}

export function isLayoutContainer(el: Element): el is HTMLElement {
  return el instanceof HTMLElement && el.getAttribute('data-layout') !== 'none' && el.matches(CONTAINERS);
}

/** The motion tokens from tokens.css, with the same values as fallbacks. */
function readMotion(): Motion {
  const style = getComputedStyle(document.documentElement);
  const ms = (name: string, fallback: number) => {
    const value = Number.parseFloat(style.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
  };
  return {
    move: ms('--duration-normal', 380),
    enter: ms('--duration-enter', 480),
    exit: ms('--duration-popup', 200),
    ease: style.getPropertyValue('--ease').trim() || 'cubic-bezier(0.55, 0, 0.17, 1)',
    easeBack: style.getPropertyValue('--ease-back').trim() || 'cubic-bezier(0.83, 0, 0.45, 1)',
  };
}

/** Where an element is laid out on the page, ignoring transforms and scrolling. Null when it is not drawn. */
function boxOf(el: HTMLElement): Box | null {
  if (!el.isConnected || el.offsetParent === null) return null;
  let x = 0;
  let y = 0;
  for (let node: Element | null = el; node instanceof HTMLElement; node = node.offsetParent) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

function relative(box: Box | null, to: Box): Box | null {
  return box && { x: box.x - to.x, y: box.y - to.y, w: box.w, h: box.h };
}

function depth(el: Element): number {
  let n = 0;
  for (let node = el.parentElement; node; node = node.parentElement) n += 1;
  return n;
}

function canAnimateHeight(el: HTMLElement): boolean {
  const display = getComputedStyle(el).display;
  return !display.startsWith('table') && !display.startsWith('inline') && display !== 'contents';
}

/**
 * Starts watching `root` and everything in it. Returns a function that stops. Does nothing
 * where the Web Animations API is missing (the test environment, for one).
 */
export function startLayoutMotion(root: HTMLElement = document.body): () => void {
  if (typeof MutationObserver === 'undefined' || typeof Element.prototype.animate !== 'function') return () => undefined;

  /** Each child's box relative to its container when last measured; null while it was not drawn. */
  const places = new WeakMap<Element, Box | null>();
  /** Each container's size when last measured. */
  const sizes = new WeakMap<Element, { w: number; h: number }>();
  /** Containers measured at least once: only these animate. */
  const known = new WeakSet<Element>();
  /** Height animations in progress, by container. */
  const growing = new Map<HTMLElement, Growth>();
  let frame = 0;

  const resize = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const el = entry.target as HTMLElement;
      if (growing.has(el) || !el.isConnected) continue;
      const before = sizes.get(el);
      // A width change from outside (the window, a scroll bar) moves things inside without
      // anything being added or removed. Take the new arrangement as it is.
      if (!before || Math.abs(before.w - el.offsetWidth) > EPSILON) measure(el);
      else sizes.set(el, { w: el.offsetWidth, h: el.offsetHeight });
    }
  });

  /** Records where a container and its children are now, without animating anything. */
  function measure(container: HTMLElement) {
    if (!known.has(container)) {
      known.add(container);
      resize.observe(container);
    }
    const box = boxOf(container);
    if (!box) return;
    sizes.set(container, { w: box.w, h: box.h });
    for (const child of container.children) {
      if (child instanceof HTMLElement && !child.hasAttribute(GHOST)) places.set(child, relative(boxOf(child), box));
    }
  }

  function measureWithin(el: Element) {
    if (isLayoutContainer(el)) measure(el);
    for (const inner of el.querySelectorAll(CONTAINERS)) if (isLayoutContainer(inner)) measure(inner);
  }

  function measureAround(el: Element) {
    for (let node = el.parentElement; node && node !== root.parentElement; node = node.parentElement) {
      if (isLayoutContainer(node)) measure(node);
    }
  }

  /** Stops watching containers that have left the page. */
  function forget(el: Element) {
    if (el.isConnected) return;
    for (const c of [el, ...el.querySelectorAll(CONTAINERS)]) {
      resize.unobserve(c);
      known.delete(c);
    }
  }

  /** While a container grows, the containers around it are re-measured each frame, so a change mid-way starts from what is on screen. */
  function follow() {
    if (frame) return;
    const tick = () => {
      frame = 0;
      if (growing.size === 0) return;
      for (const el of growing.keys()) measureAround(el);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }

  function slide(child: HTMLElement, dx: number, dy: number, motion: Motion) {
    if (getComputedStyle(child).display === 'inline') return;
    child.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: motion.move, easing: motion.ease, composite: 'add' });
  }

  function enter(child: HTMLElement, motion: Motion) {
    // Rows, cards and pop-ups that already have an entrance in base.css keep their own.
    if (child.getAnimations().some((a) => a.playState === 'running' || a.playState === 'paused')) return;
    const timing = { duration: motion.enter, easing: motion.ease, delay: motion.move * 0.25, fill: 'backwards' as const };
    child.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    if (getComputedStyle(child).display !== 'inline') {
      child.animate([{ translate: `0px ${RISE}px` }, { translate: '0px 0px' }], { ...timing, composite: 'add' });
    }
  }

  /** Puts a removed child back where it was, out of the flow, and fades it out. */
  function leave({ node, container, next }: Leaving, place: Box, at: Box, motion: Motion) {
    if (/^(TR|TD|TH|THEAD|TBODY|TFOOT|COL|COLGROUP|CAPTION)$/.test(node.tagName)) return;
    node.setAttribute(GHOST, '');
    node.setAttribute('aria-hidden', 'true');
    node.inert = true;
    Object.assign(node.style, {
      position: 'absolute',
      left: '0px',
      top: '0px',
      width: `${place.w}px`,
      height: `${place.h}px`,
      margin: '0px',
      boxSizing: 'border-box',
      pointerEvents: 'none',
    });
    container.insertBefore(node, next && next.parentNode === container ? next : null);
    const origin = boxOf(node);
    if (!origin) {
      node.remove();
      return;
    }
    node.style.left = `${at.x + place.x - origin.x}px`;
    node.style.top = `${at.y + place.y - origin.y}px`;
    const fade = node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: motion.exit, easing: motion.easeBack, fill: 'forwards' });
    const gone = () => {
      node.remove();
      forget(node);
    };
    fade.onfinish = gone;
    fade.oncancel = gone;
  }

  /** Animates a container's height from `from` to `to`; `elapsed` resumes one cut short. */
  function grow(container: HTMLElement, from: number, to: number, motion: Motion, elapsed = 0) {
    const style = getComputedStyle(container);
    // Keyframe heights are in the box the element sizes by; offsetHeight is the border box.
    const extra =
      style.boxSizing === 'content-box'
        ? Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom) + Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth)
        : 0;
    // Clip only up and down, so shadows and focus rings at the sides are not cut while it grows.
    const animation = container.animate(
      [
        { height: `${from - extra}px`, overflowY: 'clip' },
        { height: `${to - extra}px`, overflowY: 'clip' },
      ],
      { duration: motion.move, easing: motion.ease },
    );
    if (elapsed > 0) animation.currentTime = elapsed;
    growing.set(container, { from, to, animation });
    const done = (finished: boolean) => {
      if (growing.get(container)?.animation !== animation) return;
      growing.delete(container);
      if (finished && container.isConnected) {
        measure(container);
        measureAround(container);
      }
    };
    animation.onfinish = () => done(true);
    animation.oncancel = () => done(false);
    follow();
  }

  function onMutations(records: MutationRecord[]) {
    // A height animation can finish before its finish event is delivered (a hidden window
    // delivers none). Settle those first, so nothing below starts from a stale measurement.
    for (const [el, growth] of growing) {
      if (growth.animation.playState !== 'finished') continue;
      growing.delete(el);
      if (!el.isConnected) continue;
      measure(el);
      measureAround(el);
    }

    const touched = new Set<HTMLElement>();
    const visited = new Set<Element>();
    const added = new Set<Element>();
    const removed = new Set<Element>();
    const leaving: Leaving[] = [];
    const resumed: Element[] = [];

    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      if (!target || target.closest(`[${GHOST}]`)) continue;
      if (record.type === 'attributes' && record.attributeName === 'data-layout') {
        if (target.getAttribute('data-layout') !== 'none' && record.oldValue === 'none') resumed.push(target);
        continue;
      }
      if (target.closest(OFF)) continue;
      // A removed child being put back to fade out, or taken away when it has: not a change.
      if (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every((n) => n instanceof Element && n.hasAttribute(GHOST))) continue;
      for (const node of record.addedNodes) if (node instanceof Element && !node.hasAttribute(GHOST)) added.add(node);
      for (const node of record.removedNodes) if (node instanceof Element) removed.add(node);
      if (isLayoutContainer(target)) {
        for (const node of record.removedNodes) {
          if (node instanceof HTMLElement && !node.hasAttribute(GHOST)) leaving.push({ node, container: target, next: record.nextSibling });
        }
      }
      for (let el: Element | null = target; el && el !== root.parentElement; el = el.parentElement) {
        if (visited.has(el)) break;
        visited.add(el);
        if (isLayoutContainer(el)) touched.add(el);
      }
    }

    const motion = readMotion();
    const animate = motion.move > 0 && document.visibilityState === 'visible';
    // Innermost first: a container that starts growing holds its old height while the ones
    // around it are measured, so they see nothing to animate for that change.
    const order = [...touched].filter((c) => known.has(c) && c.isConnected).sort((a, b) => depth(b) - depth(a));

    // What is on screen now: a container mid-way through growing is at its animated height.
    const shown = new Map<HTMLElement, number | undefined>();
    for (const c of order) shown.set(c, growing.has(c) ? c.offsetHeight : sizes.get(c)?.h);
    // Where everything will end up, with every container at its full new height.
    const cut = new Map<HTMLElement, { from: number; to: number; elapsed: number }>();
    for (const c of order) {
      const growth = growing.get(c);
      if (!growth) continue;
      cut.set(c, { from: growth.from, to: growth.to, elapsed: Number(growth.animation.currentTime ?? 0) });
      growing.delete(c);
      growth.animation.cancel();
    }
    const full = new Map<HTMLElement, number>();
    for (const c of order) full.set(c, c.offsetHeight);

    for (const container of order) {
      const at = boxOf(container);
      if (!at) continue;
      for (const child of container.children) {
        if (!(child instanceof HTMLElement) || child.hasAttribute(GHOST)) continue;
        const before = places.get(child);
        const now = relative(boxOf(child), at);
        places.set(child, now);
        if (!animate || !now) continue;
        if (before === undefined) {
          if (added.has(child)) enter(child, motion);
        } else if (before === null) {
          enter(child, motion);
        } else {
          const dx = before.x - now.x;
          const dy = before.y - now.y;
          if (Math.abs(dx) > EPSILON || Math.abs(dy) > EPSILON) slide(child, dx, dy, motion);
        }
      }

      for (const item of leaving) {
        if (item.container !== container || item.node.isConnected) continue;
        const place = places.get(item.node);
        places.delete(item.node);
        if (animate && place) leave(item, place, at, motion);
      }

      const from = shown.get(container);
      const to = full.get(container) ?? at.h;
      const resume = cut.get(container);
      sizes.set(container, { w: at.w, h: to });
      if (!animate || from === undefined || !canAnimateHeight(container)) continue;
      // Still heading for the same height: carry on exactly where it was, so a change that
      // does not affect this container's height never restarts its curve.
      if (resume && Math.abs(resume.to - to) <= EPSILON) grow(container, resume.from, resume.to, motion, resume.elapsed);
      else if (Math.abs(from - to) > EPSILON) grow(container, from, to, motion);
    }

    for (const node of removed) if (!node.isConnected && !node.hasAttribute(GHOST)) forget(node);
    // Containers that arrived with this change start from where they were first drawn.
    for (const node of added) if (node.isConnected) measureWithin(node);
    for (const el of resumed) {
      if (!el.isConnected) continue;
      measureWithin(el);
      measureAround(el);
    }
  }

  const observer = new MutationObserver(onMutations);
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ['class', 'style', 'hidden', 'open', 'data-layout'],
  });
  measureWithin(root);

  // A web font arriving reflows text everywhere; take the new arrangement as it is.
  const onFonts = () => measureWithin(root);
  document.fonts?.addEventListener('loadingdone', onFonts);

  return () => {
    observer.disconnect();
    resize.disconnect();
    cancelAnimationFrame(frame);
    document.fonts?.removeEventListener('loadingdone', onFonts);
  };
}
