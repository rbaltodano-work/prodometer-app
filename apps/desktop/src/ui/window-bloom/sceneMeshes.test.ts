import { describe, expect, it } from 'vitest';
import { PART, VERTEX_FLOATS, buildGarden, type GardenScene } from './geometry';

const SCENES: GardenScene[] = ['reef', 'terrarium', 'winter', 'pressed'];

describe('the scenes’ meshes', () => {
  for (const scene of SCENES) {
    it(`builds ${scene} as whole triangles of finite vertices`, () => {
      const { vertices, indices } = buildGarden(scene, true);
      const count = vertices.length / VERTEX_FLOATS;
      expect(count).toBeGreaterThan(1000);
      expect(indices.length % 3).toBe(0);
      expect(vertices.every(Number.isFinite)).toBe(true);
      expect(indices.reduce((max, i) => Math.max(max, i), 0)).toBeLessThan(count);
    });
  }

  it('presses every specimen flat just behind the glass', () => {
    const { vertices } = buildGarden('pressed', true);
    for (let i = 0; i < vertices.length; i += VERTEX_FLOATS) {
      expect(vertices[i + 2]).toBeGreaterThan(0.85);
      expect(vertices[i + 2]).toBeLessThan(0.93);
    }
  });

  it('plants the original garden’s grass only in the garden', () => {
    const grassIn = (scene: GardenScene) => {
      const { vertices } = buildGarden(scene, true);
      let grass = 0;
      for (let i = 0; i < vertices.length; i += VERTEX_FLOATS) if (vertices[i + 6] === PART.grass) grass++;
      return grass;
    };
    expect(grassIn('reef')).toBe(0);
    expect(grassIn('garden')).toBeGreaterThan(0);
  });
});
