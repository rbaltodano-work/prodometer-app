import { afterEach, describe, expect, it } from 'vitest';
import { forgetCanvases, moveBlock, normalizeCanvases, placeBlocks, readCanvas, resetCanvas } from './projectCanvas';

afterEach(() => {
  window.localStorage.clear();
  forgetCanvases();
});

const block = (id: string, width: number, height: number) => ({ id, width, height });

describe('placeBlocks', () => {
  it('staggers the default cards and leaves room between them', () => {
    const placed = placeBlocks([block('a', 400, 100), block('b', 400, 300), block('c', 400, 200), block('d', 400, 50)], {}, 1320);
    expect(placed.map(({ id, x, y }) => ({ id, x, y }))).toEqual([
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 440, y: 56 },
      { id: 'c', x: 880, y: 24 },
      { id: 'd', x: 0, y: 180 },
    ]);
  });

  it('keeps a moved block where it was put and places the others around it', () => {
    const placed = placeBlocks([block('a', 400, 100), block('b', 400, 100)], { a: { x: 0, y: 24, z: 1 } }, 400);
    expect(placed.find((p) => p.id === 'a')).toMatchObject({ x: 0, y: 24 });
    expect(placed.find((p) => p.id === 'b')).toMatchObject({ x: 0, y: 156 });
  });

  it('keeps a moved block inside a narrower board', () => {
    const [a] = placeBlocks([block('a', 300, 100)], { a: { x: 800, y: 40, z: 1 } }, 500);
    expect(a).toMatchObject({ x: 200, y: 40 });
  });

  it('leaves out a block with nothing to show', () => {
    expect(placeBlocks([block('a', 300, 0), block('b', 300, 10)], {}, 500).map((p) => p.id)).toEqual(['b']);
  });
});

describe('storage', () => {
  it('saves a snapped position, puts the last block moved on top, and resets', () => {
    moveBlock('p1', 'a', 13, 21);
    moveBlock('p1', 'b', 100, 100);
    expect(readCanvas('p1')).toEqual({ a: { x: 16, y: 24, z: 1 }, b: { x: 104, y: 104, z: 2 } });
    forgetCanvases();
    expect(readCanvas('p1').a).toEqual({ x: 16, y: 24, z: 1 });
    resetCanvas('p1');
    expect(readCanvas('p1')).toEqual({});
  });

  it('keeps only finite, non-negative coordinates', () => {
    expect(normalizeCanvases({ p: { a: { x: 1, y: 2, z: 3 }, b: { x: -1, y: 2 }, c: 'no', d: { x: 1, y: 'x' } }, q: [], r: { e: null } })).toEqual({ p: { a: { x: 1, y: 2, z: 3 } } });
    expect(normalizeCanvases('nonsense')).toEqual({});
  });
});
