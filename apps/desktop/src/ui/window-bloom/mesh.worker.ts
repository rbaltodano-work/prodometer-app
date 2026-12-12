// WEB PORT: builds the garden's mesh off the main thread, in drawing order (order.ts).
// Building it takes about 200 ms, long enough to drop a dozen frames of the page if it ran
// there. See mesh.ts.

import { buildGarden, type GardenScene } from './geometry';
import { sortFrontToBack } from './order';

export type MeshRequest = { scene: GardenScene; glass: boolean };

self.onmessage = (event: MessageEvent<MeshRequest>) => {
  const { scene, glass } = event.data;
  const mesh = sortFrontToBack(buildGarden(scene, glass));
  // Hand the buffers over rather than copying them.
  (self as unknown as Worker).postMessage(mesh, [mesh.vertices.buffer, mesh.indices.buffer]);
};
