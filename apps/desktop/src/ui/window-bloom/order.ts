// WEB PORT: draws the garden front to back, in clusters.
//
// The scene pass is depth-tested and its fragment shader never discards, so the GPU skips
// shading any fragment already hidden by something nearer, but only if the nearer thing
// was drawn first. As built, the grass comes last and its rows run back to front, so on a
// wide screen, where the whole bed is in view, most blades were shaded and then covered.
// Sorting by depth, nearest first, halved the scene pass at 1920×1080 on an integrated GPU.
// The picture is the same: nothing is blended. The wind moves things a little, so the order
// is close to right rather than exact.
//
// Triangles are sorted in clusters of CLUSTER, as built, rather than one by one: the
// geometry builds each petal, leaf and blade as a run of neighbouring triangles sharing
// vertices, and keeping those runs together lets the GPU reuse each vertex it has just
// shaded. Sorting single triangles scattered them across the whole mesh, so most vertices
// were shaded about three times over; that cost more than the hidden fragments it saved
// (about 1.5 ms a frame on an M4 Pro). A cluster is placed by its nearest point.

import { VERTEX_FLOATS, type GardenMesh } from './geometry';

/** Triangles kept together in build order. */
const CLUSTER = 128;

export function sortFrontToBack(mesh: GardenMesh): GardenMesh {
  const { vertices, indices } = mesh;
  const triangles = indices.length / 3;
  const clusters = Math.ceil(triangles / CLUSTER);
  // The viewer is at +z: a larger z is nearer.
  const depth = new Float32Array(clusters);
  const order = new Uint32Array(clusters);
  for (let c = 0; c < clusters; c++) {
    let nearest = -Infinity;
    const end = Math.min(triangles, (c + 1) * CLUSTER) * 3;
    for (let i = c * CLUSTER * 3; i < end; i++) nearest = Math.max(nearest, vertices[indices[i]! * VERTEX_FLOATS + 2]!);
    depth[c] = nearest;
    order[c] = c;
  }
  order.sort((p, q) => depth[q]! - depth[p]!);
  const sorted = new Uint32Array(indices.length);
  let at = 0;
  for (const c of order) {
    const run = indices.subarray(c * CLUSTER * 3, Math.min(triangles, (c + 1) * CLUSTER) * 3);
    sorted.set(run, at);
    at += run.length;
  }
  return { vertices, indices: sorted };
}
