// WEB PORT: which part of the garden can ever be seen sharp through the glass.
//
// Through the frosted glass, only what is within a hand's width of the pane is drawn sharp
// (layer 0 in shader.ts); everything further back goes into blurred layers drawn at a half
// or less of the screen's resolution. The full-resolution scene pass exists only for that
// sharp layer, the contact shadows of flowers pressed on the pane, and the pane's lighter
// touch on them, and all three vanish past the same distance behind the glass.
//
// So the full-resolution pass draws only the triangles that can ever come that close,
// whatever the wind does, and shades only the fragments that actually do (the shader gets
// the distance as NEAR_DISTANCE); the blurred layers come from a half-resolution pass over
// the whole garden. Nothing visible changes: the sharp layer, contact shadows and pressed
// glass read the same pixels as before, and the blurred layers average the same area.
//
// The bounds here mirror shader.ts (blurShare, layerAt, bend, grassOffsetU, flutter) and are
// kept conservative, so a triangle is never left out that the wind could carry into reach.

import type { WindowBloomConfig } from './constants';
import { GARDEN_ROOT, PART, VERTEX_FLOATS, type GardenMesh } from './geometry';
import { GLASS_DEPTHS } from './shader';

const { glassZ, clearDepth, farDistance, blurRise, blurEaseIn, bend } = GLASS_DEPTHS;

/** Slack added to every bound, for rounding in the shader's constants. */
const SLACK = 0.01;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** shader.ts blurShare: blur at a distance behind the glass, as a share of maxBlur. */
export function blurShare(distance: number, frost: number): number {
  const t = Math.min(Math.max((distance - clearDepth) / (farDistance - clearDepth), 0), 1);
  const quick = (1 - Math.exp(-t * blurRise)) / (1 - Math.exp(-blurRise));
  const ramp = smoothstep(0, blurEaseIn, t);
  return Math.pow(quick * ramp, 10 / Math.max(frost, 0.5));
}

/**
 * Distance behind the glass past which nothing reaches the sharp layer (layerAt ≥ 1, so
 * blurShare ≥ 1/4), casts a contact shadow (the same test) or counts as pressed on the
 * pane (CLEAR_DEPTH × 1.8). blurShare only grows with distance, so it is found by halving.
 */
export function nearDistance(config: Pick<WindowBloomConfig, 'frost'>): number {
  let low = 0;
  let high: number = farDistance;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (blurShare(mid, config.frost) >= 0.25) high = mid;
    else low = mid;
  }
  return Math.max(high, clearDepth * 1.8) + SLACK;
}

/** The nearest (largest) z a vertex can reach in the wind, by shader.ts place(). */
function reach(vertices: Float32Array, v: number, sway: number): number {
  const o = v * VERTEX_FLOATS;
  const z = vertices[o + 2]!;
  const part = vertices[o + 6]!;
  const shade = Math.abs(vertices[o + 7]!);
  if (part === PART.grass) {
    // grassOffsetU: disp.z ≤ (0.15 + 0.10) × sway × amp (≤ 1.28) × u², u = shade clamped to 0–1.
    const u = Math.min(shade, 1);
    return z + 0.25 * sway * 1.28 * u * u;
  }
  // bend(): the forward angle is sway × BEND × depth, depth in [-0.75, 0.55], times give.
  const give = Math.max(vertices[o + 11]!, 0);
  const lo = -0.75 * sway * bend * give;
  const hi = 0.55 * sway * bend * give;
  // bent(): turned about the roots' x axis, z' = r sin(angle + φ); the sideways turn keeps z.
  const y = vertices[o + 1]! - GARDEN_ROOT[1];
  const zr = z - GARDEN_ROOT[2];
  const r = Math.hypot(y, zr);
  const phi = Math.atan2(zr, y);
  const a = phi + Math.min(lo, hi);
  const b = phi + Math.max(lo, hi);
  let best = Math.max(r * Math.sin(a), r * Math.sin(b));
  for (const top of [Math.PI / 2, -1.5 * Math.PI, 2.5 * Math.PI]) if (a <= top && top <= b) best = r;
  // flutter(): petals move along their normal by up to sway × 0.016 × shade², leaves 0.010 × shade.
  const flutter = part === PART.petal ? 0.016 * shade * shade : part === PART.leaf ? 0.01 * shade : 0;
  return GARDEN_ROOT[2] + best + flutter * sway;
}

/**
 * The triangles that can ever come within nearDistance of the glass, in the mesh's own
 * (front to back) order. Pressing on the pane only pushes flowers back, so it is ignored.
 */
export function nearIndices(mesh: GardenMesh, config: Pick<WindowBloomConfig, 'frost' | 'sway'>): Uint32Array {
  const { vertices, indices } = mesh;
  const sway = Math.abs(config.sway);
  const threshold = glassZ - nearDistance(config) - SLACK;
  const count = vertices.length / VERTEX_FLOATS;
  const near = new Uint8Array(count);
  for (let v = 0; v < count; v++) near[v] = reach(vertices, v, sway) > threshold ? 1 : 0;
  const out = new Uint32Array(indices.length);
  let n = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]!;
    const b = indices[i + 1]!;
    const c = indices[i + 2]!;
    if (near[a] || near[b] || near[c]) {
      out[n++] = a;
      out[n++] = b;
      out[n++] = c;
    }
  }
  return out.slice(0, n);
}
