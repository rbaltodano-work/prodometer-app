// The Gradient board background: soft colour flowing like a long exposure of petals or silk.
// Warm gold and orange drift through cool blue, ice and periwinkle, streaked along a rising
// diagonal, with a little pink coming and going, under a fine film grain (app.css).
//
// The field is worked out on a coarse grid, one value every CELL_PX, written into a canvas
// that small, and the browser stretches that canvas over the page: its smoothing is the blur.
// A frame costs a few thousand noise samples, not one per pixel.
//
// The colours are a named palette's style tokens, --ambient-gradient-<name> (stops, cool to warm)
// and --ambient-gradient-<name>-accent, read at each frame, so a theme change shows at once. How
// strongly it shows is --ambient-gradient-opacity, on the canvas in app.css. A name with no
// tokens draws nothing.
//
// Like the other patterns: reduced motion draws one still frame; time stops while `paused()`
// and while the window is hidden, and resumes where it was.

import { noise3 } from './ambient';

/** Where the canvas lives; the same shape as window-bloom's host. */
export interface FlowGradientHost {
  /** The canvas's size in CSS pixels. */
  size(): { width: number; height: number };
  /** Elements whose size decides size(). */
  watch: Element[];
  /** True while time should stand still (the last frame stays). */
  paused(): boolean;
}

/** One field value every this many CSS pixels; the canvas is stretched over the rest. */
const CELL_PX = 16;
/** How far the field is blurred before it is coloured, in cells, so colours melt into each other. */
const BLUR_CELLS = 3;
/** The flow is slow, so 24 frames a second is plenty. */
const FRAME_MS = 1000 / 24;
/** A longer gap than this (a hidden window, a pause) does not move time on. */
const MAX_STEP_MS = 250;
/** The streaks rise to the right, about 24 degrees, as in the photographs. */
const ANGLE = -0.42;
const COS = Math.cos(ANGLE);
const SIN = Math.sin(ANGLE);

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smoothstep = (a: number, b: number, t: number) => {
  const x = clamp01((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};

/**
 * The field for a cols×rows grid of cells `cell` CSS pixels apart, at `seconds`: for each cell,
 * where it sits on the palette (0 cool to 1 warm) and how much accent it carries (0 to about
 * 0.5), in that order, two numbers per cell. Pure.
 */
export function flowFrame(cols: number, rows: number, cell: number, seconds: number, out = new Float32Array(cols * rows * 2)): Float32Array {
  const t = seconds * 0.025;
  const drift = seconds * 0.008;
  for (let row = 0; row < rows; row++) {
    const y = (row + 0.5) * cell;
    for (let col = 0; col < cols; col++) {
      const x = (col + 0.5) * cell;
      // Long along the streaks, short across them: broad forms, a screen or two long.
      const along = (x * COS + y * SIN) * 0.0008 + drift;
      const across = (-x * SIN + y * COS) * 0.0019;
      // A gentle bend across the streaks only, so they stay running the same way.
      const warp = noise3(along * 0.8, across * 0.5, t) - 0.5;
      const curl = noise3(along * 1.6 + 7.1, across * 0.9, t * 1.3) - 0.5;
      const main = noise3(along + warp * 0.6, across + warp * 1.1 + curl * 0.5, t * 0.8);
      const accent = noise3(along * 0.6 + 31.7, across * 0.5, t * 0.6);
      const i = (row * cols + col) * 2;
      out[i] = clamp01(0.5 + (main - 0.5) * 1.9);
      out[i + 1] = smoothstep(0.58, 0.78, accent) * 0.5;
    }
  }
  return out;
}

/**
 * Blurs a field of `channels` numbers per cell in place: a box blur `radius` cells wide, across
 * and then down, twice over, which comes close to a Gaussian. Edges repeat their last cell, so the
 * borders keep their colour. `scratch` is reused between frames. Pure apart from the two arrays.
 */
export function blurField(field: Float32Array, cols: number, rows: number, channels: number, radius: number, scratch = new Float32Array(field.length)): Float32Array {
  if (radius < 1) return field;
  const span = radius * 2 + 1;
  const pass = (from: Float32Array, to: Float32Array, horizontal: boolean) => {
    const lines = horizontal ? rows : cols;
    const length = horizontal ? cols : rows;
    const at = (line: number, k: number) => ((horizontal ? line * cols + k : k * cols + line) * channels);
    for (let line = 0; line < lines; line++) {
      for (let c = 0; c < channels; c++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += from[at(line, Math.min(Math.max(k, 0), length - 1)) + c]!;
        for (let k = 0; k < length; k++) {
          to[at(line, k) + c] = sum / span;
          sum += from[at(line, Math.min(k + radius + 1, length - 1)) + c]! - from[at(line, Math.max(k - radius, 0)) + c]!;
        }
      }
    }
  };
  for (let round = 0; round < 2; round++) {
    pass(field, scratch, true);
    pass(scratch, field, false);
  }
  return field;
}

// ---- Colour ---------------------------------------------------------------

type Rgb = [number, number, number];
type Lab = [number, number, number];

/** "#rrggbb" or "#rgb" to 0–255 channels; anything else is null. */
export function parseHex(text: string): Rgb | null {
  const hex = text.trim().replace(/^#/, '');
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16)) as Rgb;
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const toByte = (v: number) => {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(clamp01(c) * 255);
};

function toLab([r8, g8, b8]: Rgb): Lab {
  const r = toLinear(r8);
  const g = toLinear(g8);
  const b = toLinear(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromLab([L, A, B]: Lab): Rgb {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    toByte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/**
 * For dark mode, a palette made for light: every stop's lightness moved `depth` of the way to the
 * page background `bg` (in OKLab, so hues hold), losing only half as much colour, and the background itself put in the middle, so the
 * colour glows out of the dark instead of greying it. Pure.
 */
export function deepenStops(stops: readonly Rgb[], bg: Rgb, depth: number): Rgb[] {
  const ground = toLab(bg);
  const deep = stops.map((stop) => {
    const lab = toLab(stop);
    // Darker by the full depth, but only half as much less colourful, so it does not go muddy.
    const keep = 1 - depth * 0.5;
    return fromLab([lab[0] + (ground[0] - lab[0]) * depth, lab[1] * keep, lab[2] * keep]);
  });
  const middle = Math.ceil(deep.length / 2);
  return [...deep.slice(0, middle), bg, ...deep.slice(middle)];
}

/** STEPS colours, evenly through `stops` and blended in OKLab, packed r,g,b. */
export const STEPS = 256;
export function paletteRamp(stops: readonly Rgb[]): Uint8ClampedArray {
  const ramp = new Uint8ClampedArray(STEPS * 3);
  if (stops.length === 0) return ramp;
  const labs = stops.map(toLab);
  for (let i = 0; i < STEPS; i++) {
    const at = (i / (STEPS - 1)) * (labs.length - 1);
    const from = Math.min(Math.floor(at), labs.length - 1);
    const to = Math.min(from + 1, labs.length - 1);
    const k = at - from;
    const a = labs[from]!;
    const b = labs[to]!;
    const rgb = fromLab([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
    ramp.set(rgb, i * 3);
  }
  return ramp;
}

interface Colours {
  key: string;
  ramp: Uint8ClampedArray;
  accent: Rgb;
}

function readColours(element: Element, palette: string, previous: Colours | null): Colours | null {
  const style = getComputedStyle(element);
  const stopsText = style.getPropertyValue(`--ambient-gradient-${palette}`);
  const accentText = style.getPropertyValue(`--ambient-gradient-${palette}-accent`);
  // A palette with a depth (the custom one, in dark mode) is deepened toward the page background.
  const depth = Number.parseFloat(style.getPropertyValue(`--ambient-gradient-${palette}-depth`)) || 0;
  const bgText = depth > 0 ? style.getPropertyValue('--bg') : '';
  const key = `${stopsText}|${accentText}|${depth}|${bgText}`;
  if (previous?.key === key) return previous;
  const given = stopsText.split(',').map(parseHex).filter((c): c is Rgb => c !== null);
  if (given.length < 2) return null;
  const bg = parseHex(bgText);
  const stops = depth > 0 && bg ? deepenStops(given, bg, depth) : given;
  const accent = parseHex(accentText) ?? stops[0]!;
  return { key, ramp: paletteRamp(stops), accent: depth > 0 && bg ? deepenStops([accent], bg, depth)[0]! : accent };
}

// ---- Drawing --------------------------------------------------------------

/** Starts drawing the gradient on `canvas` in `palette` (dawn, lagoon, …). Returns a function that stops it. */
export function startFlowGradient(canvas: HTMLCanvasElement, host: FlowGradientHost, palette: string): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ResizeObserver === 'undefined') return () => undefined;
  // Marks the canvas for its opacity and the grain over it (app.css).
  canvas.dataset.flow = '';

  let colours: Colours | null = null;
  let field = new Float32Array(0);
  let scratch = new Float32Array(0);
  let image: ImageData | null = null;
  let seconds = 0;
  let lastTick = 0;
  let lastDraw = -Infinity;
  let request = 0;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  function draw() {
    if (!ctx) return;
    const { width, height } = host.size();
    const cols = Math.max(2, Math.ceil(width / CELL_PX) + 1);
    const rows = Math.max(2, Math.ceil(height / CELL_PX) + 1);
    if (canvas.width !== cols || canvas.height !== rows) {
      canvas.width = cols;
      canvas.height = rows;
      image = null;
    }
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    colours = readColours(canvas, palette, colours);
    if (!colours) return;
    if (field.length !== cols * rows * 2) {
      field = new Float32Array(cols * rows * 2);
      scratch = new Float32Array(cols * rows * 2);
    }
    if (!image) image = ctx.createImageData(cols, rows);
    flowFrame(cols, rows, CELL_PX, seconds, field);
    blurField(field, cols, rows, 2, BLUR_CELLS, scratch);
    const { ramp, accent } = colours;
    const data = image.data;
    for (let i = 0, n = cols * rows; i < n; i++) {
      const step = Math.round(field[i * 2]! * (STEPS - 1)) * 3;
      const mix = field[i * 2 + 1]!;
      const o = i * 4;
      data[o] = ramp[step]! + (accent[0] - ramp[step]!) * mix;
      data[o + 1] = ramp[step + 1]! + (accent[1] - ramp[step + 1]!) * mix;
      data[o + 2] = ramp[step + 2]! + (accent[2] - ramp[step + 2]!) * mix;
      data[o + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }

  function tick(now: number) {
    request = requestAnimationFrame(tick);
    const step = lastTick ? Math.min(now - lastTick, MAX_STEP_MS) : 0;
    lastTick = now;
    if (host.paused()) return;
    seconds += step / 1000;
    if (now - lastDraw < FRAME_MS) return;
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
  host.watch.forEach((element) => resize.observe(element));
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
    delete canvas.dataset.flow;
  };
}
