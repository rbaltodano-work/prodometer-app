// The two patterns for the animated background behind the tasks board (ui/AmbientField.tsx).
// Pure: given a grid's size and a time in seconds, each says how strongly to draw every cell,
// as a level from 0 (nothing) up. The component turns levels into pixels.

/** Characters for the ASCII field, faintest first. Level 0 draws nothing. */
export const ASCII_RAMP = [' ', '·', ':', '+', '*', '#'] as const;

/** How many brightness steps the dot grid has. Level 0 is a dot at its faintest. */
export const DOT_LEVELS = 8;

/** A lattice point hashed to [0, 1). */
function hash(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

/** The twelve edge directions of a cube, one picked per lattice point. */
const GRADIENTS = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
] as const;

/**
 * Smooth gradient noise in three dimensions, in [0, 1], centred on 0.5. Gradient rather than
 * value noise, so the lattice does not show as straight seams.
 */
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const c = (dx: number, dy: number, dz: number) => {
    const g = GRADIENTS[Math.floor(hash(xi + dx, yi + dy, zi + dz) * 12)]!;
    return g[0] * (fx - dx) + g[1] * (fy - dy) + g[2] * (fz - dz);
  };
  const u = smooth(fx);
  const v = smooth(fy);
  const w = smooth(fz);
  const n = lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
  return clamp01(0.5 + 0.5 * n);
}

/**
 * Slow weather: two layers of noise, the first bent by a third, drifting sideways. Cells are
 * about twice as tall as they are wide, so rows are scaled twice as much to keep shapes round.
 * Most cells come out empty; the clouds are where it is dense.
 */
export function asciiFrame(cols: number, rows: number, seconds: number, out = new Uint8Array(cols * rows)): Uint8Array {
  const t = seconds * 0.05;
  const drift = seconds * 0.12;
  const top = ASCII_RAMP.length - 1;
  for (let row = 0; row < rows; row++) {
    const y = row * 0.11;
    for (let col = 0; col < cols; col++) {
      const x = col * 0.055 + drift;
      const warp = noise3(x * 0.4, y * 0.4, t * 0.6) * 2.2;
      const value = 0.7 * noise3(x + warp, y - warp * 0.5, t) + 0.3 * noise3(x * 2.3, y * 2.3, t * 1.8);
      const strength = clamp01((value - 0.54) / 0.16);
      out[row * cols + col] = Math.round(strength * top);
    }
  }
  return out;
}

/**
 * Graph paper with a broad band of light crossing it diagonally, one pass about every
 * 12 seconds, its brightness varied a little by slow noise so it is not a perfect stripe.
 * `gap` is the distance between dots in pixels, so the band and the grain keep their size
 * in pixels whatever the spacing.
 */
export function dotFrame(cols: number, rows: number, seconds: number, out = new Uint8Array(cols * rows), gap = 22): Uint8Array {
  const top = DOT_LEVELS - 1;
  const t = seconds * 0.05;
  for (let row = 0; row < rows; row++) {
    const y = row * gap;
    for (let col = 0; col < cols; col++) {
      const x = col * gap;
      const along = (x * 0.6 + y * 0.8) * 0.0073;
      const band = 0.5 + 0.5 * Math.sin(along - seconds * 0.5);
      const grain = noise3(x * 0.0041, y * 0.0041, t);
      const value = band * band * (0.5 + grain);
      out[row * cols + col] = Math.round(clamp01(value) * top);
    }
  }
  return out;
}
