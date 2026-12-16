// An animated background for page content: an ASCII field or a dot grid (see ui/ambient.ts),
// drawn faintly on a canvas behind the children of AmbientArea, and only within them: never
// over what comes before them in the scrolling page (the compact top nav, a project's tabs).
//
// It is decoration only: hidden from assistive technology, never in the way of the pointer,
// and it says nothing about the work on the page.
//
//   - Reduced motion: one still frame, redrawn only when the size or the theme changes.
//   - `paused` (a card being dragged): the last frame stays and time stops, so it resumes
//     where it was rather than jumping.
//   - A hidden window: the browser stops animation frames, and time stops the same way.
//
// Colours come from the style tokens --ambient-ink and --font-mono, read at each frame, so a
// theme change shows at once.
//
// A new choice crossfades: what was showing fades out (from wherever its own fade had got
// to, so switching back and forth never jumps) while the new pattern fades in over it, both
// in --duration-ambient. Each pattern is its own layer, removed once it has faded out.
//
// Window Bloom's scenes ("scene:<name>") follow the page's theme: on a dark page each is drawn
// in its night version, and a theme change crossfades like any other. The garden keeps the
// weather chosen for it; "garden:dynamic" follows the clock instead.

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { ASCII_RAMP, DOT_LEVELS, asciiFrame, dotFrame } from './ambient';
import { startWindowBloom, type WindowBloomOptions, type WindowBloomPreset, type WindowBloomScene } from './window-bloom';
import { startFlowGradient } from './flowGradient';

/**
 * "garden:<preset>" is Window Bloom (ui/window-bloom) in that weather, "garden:dynamic" with its
 * sky following the clock, and "scene:<name>" one of its other scenes; all drawn with WebGPU: a PROTOTYPE.
 */
export type AmbientPattern = 'ascii' | 'dots' | `gradient:${string}` | `garden:${WindowBloomPreset | 'dynamic'}` | `scene:${Exclude<WindowBloomScene, 'garden'>}`;

/** A pattern as drawn: a scene on a dark page is its night version. */
type DrawnPattern = AmbientPattern | `scene:${Exclude<WindowBloomScene, 'garden'>}:night`;

/** Window Bloom's options for a garden or scene pattern. */
function bloomOptions(pattern: DrawnPattern): WindowBloomOptions {
  if (pattern.startsWith('scene:')) {
    const [, scene, night] = pattern.split(':');
    return { glass: true, scene: scene as WindowBloomScene, dark: night === 'night' };
  }
  const weather = pattern.slice('garden:'.length);
  return weather === 'dynamic' ? { glass: true, clock: true } : { glass: true, preset: weather as WindowBloomPreset };
}

/** Whether the page is dark: data-theme="dark", or no data-theme and a dark system theme (as tokens.css decides). */
function pageIsDark(): boolean {
  const theme = document.documentElement.getAttribute('data-theme');
  if (theme) return theme === 'dark';
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

function subscribeTheme(onChange: () => void): () => void {
  const theme = new MutationObserver(onChange);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
  scheme?.addEventListener('change', onChange);
  return () => {
    theme.disconnect();
    scheme?.removeEventListener('change', onChange);
  };
}

/** The pattern as drawn on this page. */
function forTheme(pattern: AmbientPattern | 'off', dark: boolean): DrawnPattern | 'off' {
  return dark && pattern.startsWith('scene:') ? (`${pattern}:night` as DrawnPattern) : pattern;
}

/** One pattern on screen: arriving or shown, or fading out to make way for another. */
interface Layer {
  id: number;
  pattern: DrawnPattern;
  leaving: boolean;
}

/**
 * Page content with a background behind it, or none when `pattern` is "off". `customColors` are
 * the "gradient:custom" palette's colors, given to the gradient as --ambient-gradient-custom.
 */
export function AmbientArea({ pattern: chosen, paused, customColors, children }: { pattern: AmbientPattern | 'off'; paused?: boolean; customColors?: readonly string[]; children: ReactNode }) {
  const dark = useSyncExternalStore(subscribeTheme, pageIsDark);
  const pattern = forTheme(chosen, dark);
  const [shown, setShown] = useState(pattern);
  const [layers, setLayers] = useState<Layer[]>(() => (pattern === 'off' ? [] : [{ id: 0, pattern, leaving: false }]));

  // A new choice: every layer starts to leave, and the new pattern (if any) arrives over them.
  if (shown !== pattern) {
    setShown(pattern);
    setLayers((current) => {
      const id = current.reduce((max, layer) => Math.max(max, layer.id), -1) + 1;
      const leaving = current.map((layer) => ({ ...layer, leaving: true }));
      return pattern === 'off' ? leaving : [...leaving, { id, pattern, leaving: false }];
    });
  }

  return (
    <div className="ambient-page" style={customColors ? ({ '--ambient-gradient-custom': customColors.join(', ') } as CSSProperties) : undefined}>
      {layers.map((layer) => (
        <AmbientField
          key={layer.id}
          pattern={layer.pattern}
          paused={paused}
          leaving={layer.leaving}
          onGone={() => setLayers((current) => current.filter((other) => other.id !== layer.id))}
        />
      ))}
      {children}
    </div>
  );
}

/** The nearest ancestor that scrolls vertically. */
function scrollParent(element: Element): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return null;
}

/** The ASCII field's characters: size, and the height of a row. Width is measured. */
const ASCII_FONT_PX = 12;
const ASCII_ROW_PX = 16;
/** Distance between dots, and a dot's radius at its faintest and brightest. */
const DOT_GAP_PX = 14;
const DOT_RADIUS_MIN = 0.6;
const DOT_RADIUS_MAX = 1.15;
/** Frames per second: the characters step anyway; the dots read better a little smoother. */
const FRAME_MS: Record<'ascii' | 'dots', number> = { ascii: 100, dots: 50 };
/** A longer gap than this (a hidden window, a pause) does not move time on. */
const MAX_STEP_MS = 250;

interface Style {
  ink: string;
  mono: string;
}

function readStyle(element: Element): Style {
  const style = getComputedStyle(element);
  return {
    ink: style.getPropertyValue('--ambient-ink').trim() || 'transparent',
    mono: style.getPropertyValue('--font-mono').trim() || 'monospace',
  };
}

/** Every character of the ramp drawn once in the ink, side by side, for copying from. */
interface Atlas {
  key: string;
  canvas: HTMLCanvasElement;
  cellWidth: number;
}

function makeAtlas(style: Style, dpr: number): Atlas | null {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const font = `${ASCII_FONT_PX}px ${style.mono}`;
  ctx.font = font;
  const cellWidth = Math.ceil(ctx.measureText('M').width) + 1;
  canvas.width = Math.ceil(cellWidth * ASCII_RAMP.length * dpr);
  canvas.height = Math.ceil(ASCII_ROW_PX * dpr);
  ctx.scale(dpr, dpr);
  ctx.font = font;
  ctx.fillStyle = style.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ASCII_RAMP.forEach((glyph, index) => ctx.fillText(glyph, cellWidth * (index + 0.5), ASCII_ROW_PX / 2));
  return { key: `${style.ink}|${style.mono}|${dpr}`, canvas, cellWidth };
}

function AmbientField({ pattern, paused = false, leaving, onGone }: { pattern: DrawnPattern; paused?: boolean; leaving: boolean; onGone: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  // A leaving garden holds its last frame while it fades: two gardens drawing at once
  // would double the GPU's work for the length of the crossfade.
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;
  const onGoneRef = useRef(onGone);
  onGoneRef.current = onGone;

  // Leaving: fade out from the opacity it has now (it may still be fading in), then go.
  useEffect(() => {
    if (!leaving) return;
    const layer = layerRef.current;
    if (!layer || typeof layer.animate !== 'function') {
      onGoneRef.current();
      return;
    }
    const style = getComputedStyle(layer);
    const duration = Number.parseFloat(style.getPropertyValue('--duration-ambient'));
    const fade = layer.animate([{ opacity: style.opacity }, { opacity: 0 }], {
      duration: Number.isFinite(duration) ? duration : 0,
      easing: style.getPropertyValue('--ease').trim() || 'ease',
      fill: 'forwards',
    });
    fade.finished.then(
      () => onGoneRef.current(),
      () => undefined, // Cancelled: the layer went some other way.
    );
    return () => fade.cancel();
  }, [leaving]);

  useEffect(() => {
    const canvas = canvasRef.current;
    // The box the field is clipped to (as wide as the canvas is drawn), and the scrolling
    // page around it (as tall: the canvas covers the part in view).
    const box = canvas?.parentElement?.parentElement;
    const host = canvas ? scrollParent(canvas) : null;
    if (!canvas || !box || !host || typeof ResizeObserver === 'undefined') return;
    // The gradient draws itself (ui/flowGradient.ts) in the palette the pattern names: a small
    // canvas stretched to the same size.
    if (pattern.startsWith('gradient:')) {
      const palette = pattern.slice('gradient:'.length);
      return startFlowGradient(canvas, { size: () => ({ width: box.clientWidth, height: host.clientHeight }), watch: [host, box], paused: () => pausedRef.current || leavingRef.current }, palette);
    }
    // The garden and the scenes draw themselves, on their own WebGPU context, sized the same way.
    if (pattern !== 'ascii' && pattern !== 'dots') {
      return startWindowBloom(canvas, { size: () => ({ width: box.clientWidth, height: host.clientHeight }), watch: [host, box], paused: () => pausedRef.current || leavingRef.current }, bloomOptions(pattern));
    }
    const frameMs = FRAME_MS[pattern];
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let atlas: Atlas | null = null;
    let levels = new Uint8Array(0);
    let seconds = 0;
    let lastTick = 0;
    let lastDraw = -Infinity;
    let request = 0;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    function draw() {
      if (!canvas || !box || !host || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const width = box.clientWidth;
      const height = host.clientHeight;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }
      const style = readStyle(canvas);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (pattern === 'ascii') drawAscii(style, dpr, width, height);
      else drawDots(style, dpr, width, height);
    }

    function drawAscii(style: Style, dpr: number, width: number, height: number) {
      const key = `${style.ink}|${style.mono}|${dpr}`;
      if (atlas?.key !== key) atlas = makeAtlas(style, dpr);
      if (!atlas || !ctx) return;
      const cols = Math.ceil(width / atlas.cellWidth);
      const rows = Math.ceil(height / ASCII_ROW_PX);
      if (levels.length !== cols * rows) levels = new Uint8Array(cols * rows);
      asciiFrame(cols, rows, seconds, levels);
      const sw = atlas.cellWidth * dpr;
      const sh = ASCII_ROW_PX * dpr;
      const top = ASCII_RAMP.length - 1;
      // One pass per level, so the alpha is set once for each.
      for (let level = 1; level <= top; level++) {
        ctx.globalAlpha = 0.45 + (0.55 * level) / top;
        for (let i = 0; i < levels.length; i++) {
          if (levels[i] !== level) continue;
          const x = (i % cols) * sw;
          const y = Math.floor(i / cols) * sh;
          ctx.drawImage(atlas.canvas, level * sw, 0, sw, sh, x, y, sw, sh);
        }
      }
      ctx.globalAlpha = 1;
    }

    function drawDots(style: Style, dpr: number, width: number, height: number) {
      if (!ctx) return;
      const cols = Math.ceil(width / DOT_GAP_PX);
      const rows = Math.ceil(height / DOT_GAP_PX);
      if (levels.length !== cols * rows) levels = new Uint8Array(cols * rows);
      dotFrame(cols, rows, seconds, levels, DOT_GAP_PX);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = style.ink;
      const top = DOT_LEVELS - 1;
      for (let level = 0; level <= top; level++) {
        const share = level / top;
        const radius = DOT_RADIUS_MIN + (DOT_RADIUS_MAX - DOT_RADIUS_MIN) * share;
        ctx.globalAlpha = 0.55 + 0.45 * share;
        ctx.beginPath();
        for (let i = 0; i < levels.length; i++) {
          if (levels[i] !== level) continue;
          const x = (i % cols) * DOT_GAP_PX + DOT_GAP_PX / 2;
          const y = Math.floor(i / cols) * DOT_GAP_PX + DOT_GAP_PX / 2;
          ctx.moveTo(x + radius, y);
          ctx.arc(x, y, radius, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function tick(now: number) {
      request = requestAnimationFrame(tick);
      const step = lastTick ? Math.min(now - lastTick, MAX_STEP_MS) : 0;
      lastTick = now;
      if (pausedRef.current || leavingRef.current) return;
      seconds += step / 1000;
      if (now - lastDraw < frameMs) return;
      lastDraw = now;
      draw();
    }

    function start() {
      cancelAnimationFrame(request);
      lastTick = 0;
      if (reduce?.matches) draw();
      else request = requestAnimationFrame(tick);
    }

    // Size and theme changes: redrawn at once, which is all a still frame needs.
    const resize = new ResizeObserver(() => draw());
    resize.observe(host);
    resize.observe(box);
    const theme = new MutationObserver(() => draw());
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
    scheme?.addEventListener('change', draw);
    reduce?.addEventListener('change', start);
    start();

    return () => {
      cancelAnimationFrame(request);
      resize.disconnect();
      theme.disconnect();
      scheme?.removeEventListener('change', draw);
      reduce?.removeEventListener('change', start);
    };
  }, [pattern]);

  return (
    <div className="ambient-clip" ref={layerRef} aria-hidden="true">
      <div className="ambient">
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}
