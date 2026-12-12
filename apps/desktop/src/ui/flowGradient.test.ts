import { describe, expect, it } from 'vitest';
import { STEPS, blurField, deepenStops, flowFrame, paletteRamp, parseHex } from './flowGradient';

describe('flow gradient', () => {
  it('places every cell on the palette, spreads across it, and moves with time', () => {
    const a = flowFrame(60, 40, 16, 0);
    const b = flowFrame(60, 40, 16, 4);
    const positions = a.filter((_, i) => i % 2 === 0);
    const accents = a.filter((_, i) => i % 2 === 1);
    expect(Math.min(...positions)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...positions)).toBeLessThanOrEqual(1);
    // Cool and warm both appear, not one flat colour.
    expect(Math.max(...positions) - Math.min(...positions)).toBeGreaterThan(0.5);
    expect(Math.max(...accents)).toBeLessThanOrEqual(0.5);
    expect(a).not.toEqual(b);
  });

  it('reads hex colours and nothing else', () => {
    expect(parseHex(' #6ea9f2')).toEqual([110, 169, 242]);
    expect(parseHex('#fff')).toEqual([255, 255, 255]);
    expect(parseHex('rgb(1 2 3)')).toBeNull();
    expect(parseHex('#12345')).toBeNull();
  });

  it('runs the ramp from the first stop to the last', () => {
    const ramp = paletteRamp([
      [110, 169, 242],
      [241, 138, 51],
    ]);
    expect(ramp.length).toBe(STEPS * 3);
    expect([...ramp.slice(0, 3)]).toEqual([110, 169, 242]);
    expect([...ramp.slice(-3)]).toEqual([241, 138, 51]);
  });

  it('blurs a hard edge into a slope, keeping the average and the borders', () => {
    // Two channels, 10×1: the first half 0, the second half 1.
    const field = new Float32Array(20);
    for (let col = 5; col < 10; col++) field[col * 2] = 1;
    blurField(field, 10, 1, 2, 2);
    const first = [...field].filter((_, i) => i % 2 === 0);
    expect(first[4]! > 0 && first[4]! < 0.5).toBe(true);
    expect(first[5]! > 0.5 && first[5]! < 1).toBe(true);
    expect(first[0]).toBeCloseTo(0, 5);
    expect(first[9]).toBeCloseTo(1, 5);
    expect(first.reduce((a, b) => a + b, 0)).toBeCloseTo(5, 4);
  });

  it('deepens a light palette toward the background, with the background in the middle', () => {
    const deep = deepenStops([[240, 160, 200], [120, 170, 240]], [21, 21, 21], 0.5);
    expect(deep).toHaveLength(3);
    expect(deep[1]).toEqual([21, 21, 21]);
    // Darker than it was, but still more red than blue.
    expect(deep[0]![0]).toBeLessThan(240);
    expect(deep[0]![0]).toBeGreaterThan(deep[0]![2]!);
  });
});
