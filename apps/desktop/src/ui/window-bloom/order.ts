// WEB PORT: draws the garden front to back.
//
// The scene pass is depth-tested and its fragment shader never discards, so the GPU skips
// shading any fragment already hidden by something nearer, but only if the nearer thing
// was drawn first. As built, the grass comes last and its rows run back to front, so on a
// wide screen, where the whole bed is in view, most blades were shaded and then covered.
// Sorting the triangles by depth, nearest first, halved the scene pass at 1920×1080
// (about 12 ms to 6 ms on an integrated GPU). The picture is the same: nothing is blended.
// The wind moves things a little, so the order is close to right rather than exact.

import { VERTEX_FLOATS, type GardenMesh } from './geometry';

export function sortFrontToBack(mesh: GardenMesh): GardenMesh {
  const { vertices, indices } = mesh;
  const count = indices.length / 3;
  // The viewer is at +z: a larger z is nearer.
  const depth = new Float32Array(count);
  const order = new Uint32Array(count);
  for (let t = 0; t < count; t++) {
    const a = indices[t * 3]!;
    const b = indices[t * 3 + 1]!;
    const c = indices[t * 3 + 2]!;
    depth[t] = vertices[a * VERTEX_FLOATS + 2]! + vertices[b * VERTEX_FLOATS + 2]! + vertices[c * VERTEX_FLOATS + 2]!;
    order[t] = t;
  }
  order.sort((p, q) => depth[q]! - depth[p]!);
  const sorted = new Uint32Array(indices.length);
  for (let i = 0; i < count; i++) {
    const t = order[i]!;
    sorted[i * 3] = indices[t * 3]!;
    sorted[i * 3 + 1] = indices[t * 3 + 1]!;
    sorted[i * 3 + 2] = indices[t * 3 + 2]!;
  }
  return { vertices, indices: sorted };
}
