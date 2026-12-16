import { describe, expect, it } from 'vitest';
import { DEFAULTS } from './constants';
import { GARDEN_ROOT, PART, VERTEX_FLOATS, type GardenMesh } from './geometry';
import { blurShare, nearDistance, nearIndices } from './near';
import { GLASS_DEPTHS } from './shader';

/** One vertex: position, part, shade and give; everything else zero. */
function vertex(x: number, y: number, z: number, part: number, give = 0, shade = 1): number[] {
  const v = new Array<number>(VERTEX_FLOATS).fill(0);
  v[0] = x;
  v[1] = y;
  v[2] = z;
  v[6] = part;
  v[7] = shade;
  v[11] = give;
  return v;
}

/** A mesh of separate triangles, each three copies of one vertex spread a little in x. */
function mesh(...triangles: number[][]): GardenMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  triangles.forEach((v, t) => {
    for (let k = 0; k < 3; k++) {
      vertices.push(...v.map((value, i) => (i === 0 ? value + k * 0.01 : value)));
      indices.push(t * 3 + k);
    }
  });
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

describe('what the garden draws at full resolution', () => {
  it('stops where nothing could still be seen sharp, cast a contact shadow or press on the pane', () => {
    const near = nearDistance(DEFAULTS);
    // Just inside, a surface could still reach the sharp layer (blurShare < 1/4)...
    expect(blurShare(near - 0.02, DEFAULTS.frost)).toBeLessThan(0.25);
    // ...and past it, nothing can.
    expect(blurShare(near, DEFAULTS.frost)).toBeGreaterThanOrEqual(0.25);
    expect(near).toBeGreaterThanOrEqual(GLASS_DEPTHS.clearDepth * 1.8);
  });

  it('reaches further back when the frost softens near flowers later', () => {
    expect(nearDistance({ frost: 6 })).toBeGreaterThan(nearDistance({ frost: 18 }));
  });

  it('keeps what touches the glass and drops what sits far behind it', () => {
    const glass = GLASS_DEPTHS.glassZ;
    const garden = mesh(vertex(0, 0, glass - 0.02, PART.petal), vertex(0, 0, glass - 1.5, PART.petal));
    expect(Array.from(nearIndices(garden, { ...DEFAULTS, sway: 0 }))).toEqual([0, 1, 2]);
  });

  it('keeps a flower the wind can carry to the glass, but not when the air is still', () => {
    // High on a long stem, a little too far back to be sharp at rest.
    const back = GLASS_DEPTHS.glassZ - nearDistance(DEFAULTS) - 0.1;
    const garden = mesh(vertex(0, GARDEN_ROOT[1] + 6, back, PART.petal, 1));
    expect(nearIndices(garden, { ...DEFAULTS, sway: 0 }).length).toBe(0);
    expect(nearIndices(garden, { ...DEFAULTS, sway: 1 }).length).toBe(3);
  });

  it('keeps a grass blade whose tip the wind can push to the glass', () => {
    const back = GLASS_DEPTHS.glassZ - nearDistance(DEFAULTS) - 0.05;
    const garden = mesh(vertex(0, 0, back, PART.grass, 0, 1));
    expect(nearIndices(garden, { ...DEFAULTS, sway: 0 }).length).toBe(0);
    expect(nearIndices(garden, { ...DEFAULTS, sway: 0.5 }).length).toBe(3);
  });
});
