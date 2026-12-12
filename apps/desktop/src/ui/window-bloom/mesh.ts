// WEB PORT: the garden's mesh, built once per page and off the main thread.
//
// The mesh depends only on the scene and on glass (the build is seeded), so every garden on
// the page, whatever its weather, shares one: switching weather or opening another board
// costs no rebuild. It is about 10 MB, kept while the page is open. The renderer copies it
// to the GPU, so sharing the arrays is safe.
//
// Built in a worker (mesh.worker.ts) where the page can start one; otherwise here, after a
// yield, as the original did.

import { buildGarden, type GardenMesh, type GardenScene } from './geometry';
import { sortFrontToBack } from './order';
import type { MeshRequest } from './mesh.worker';

const built = new Map<string, Promise<GardenMesh>>();

export function loadGardenMesh(scene: GardenScene, glass: boolean): Promise<GardenMesh> {
  const key = `${scene}|${glass}`;
  let mesh = built.get(key);
  if (!mesh) {
    mesh = buildInWorker({ scene, glass }).catch(() => sortFrontToBack(buildGarden(scene, glass)));
    // A failure is not remembered: the next garden tries again.
    mesh.catch(() => built.delete(key));
    built.set(key, mesh);
  }
  return mesh;
}

function buildInWorker(request: MeshRequest): Promise<GardenMesh> {
  if (typeof Worker === 'undefined') return Promise.reject(new Error('no workers'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./mesh.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<GardenMesh>) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      event.preventDefault();
      reject(new Error(event.message || 'the mesh worker failed'));
    };
    worker.postMessage(request);
  });
}
