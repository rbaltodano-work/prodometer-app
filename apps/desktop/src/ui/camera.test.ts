import { describe, expect, it } from 'vitest';
import { MAX_SCALE, MIN_SCALE, clampCamera, fitCamera, revealRect, wheelFactor, zoomAt } from './camera';

describe('zooming', () => {
  it('keeps the drawing still under the point zoomed at', () => {
    const before = { x: 10, y: 20, scale: 1 };
    const after = zoomAt(before, 2, { x: 110, y: 70 });
    // The drawing point under (110, 70) was (100, 50); it is still there.
    expect(after).toEqual({ x: -90, y: -30, scale: 2 });
    expect(after.x + 100 * after.scale).toBe(110);
  });

  it('stops at the smallest and largest scale', () => {
    expect(zoomAt({ x: 0, y: 0, scale: 1 }, 100, { x: 0, y: 0 }).scale).toBe(MAX_SCALE);
    expect(zoomAt({ x: 0, y: 0, scale: 1 }, 0.01, { x: 0, y: 0 }).scale).toBe(MIN_SCALE);
  });

  it('turns a wheel movement into a factor: up enlarges, down shrinks, lines count as pixels', () => {
    expect(wheelFactor(-100, 0)).toBeGreaterThan(1);
    expect(wheelFactor(100, 0)).toBeLessThan(1);
    expect(wheelFactor(3, 1)).toBeCloseTo(wheelFactor(48, 0));
    expect(wheelFactor(100000, 0)).toBe(wheelFactor(100, 0));
  });
});

describe('panning limits', () => {
  const content = { width: 1000, height: 600 };
  const view = { width: 500, height: 400 };

  it('leaves a camera that shows the drawing alone', () => {
    expect(clampCamera({ x: -200, y: -100, scale: 1 }, content, view)).toEqual({ x: -200, y: -100, scale: 1 });
  });

  it('keeps some of the drawing in view however far it is pushed', () => {
    expect(clampCamera({ x: 5000, y: 5000, scale: 1 }, content, view)).toEqual({ x: 420, y: 320, scale: 1 });
    expect(clampCamera({ x: -5000, y: -5000, scale: 1 }, content, view)).toEqual({ x: -920, y: -520, scale: 1 });
  });
});

describe('fitting and revealing', () => {
  it('fits the whole drawing, centred, without enlarging it', () => {
    expect(fitCamera({ width: 1000, height: 400 }, { width: 500, height: 400 })).toEqual({ x: 0, y: 100, scale: 0.5 });
    expect(fitCamera({ width: 100, height: 100 }, { width: 500, height: 400 })).toEqual({ x: 200, y: 150, scale: 1 });
    // Clear of a 40px bar along the bottom: 300 high in 360.
    expect(fitCamera({ width: 300, height: 600 }, { width: 500, height: 400 }, 1, { top: 0, right: 0, bottom: 40, left: 0 })).toEqual({ x: 160, y: 0, scale: 0.6 });
  });

  it('pans just enough to show a label, and not at all when it is in view', () => {
    const camera = { x: 0, y: 0, scale: 1 };
    const view = { width: 500, height: 400 };
    expect(revealRect(camera, { x: 100, y: 100, width: 100, height: 30 }, view)).toEqual(camera);
    expect(revealRect(camera, { x: 600, y: 100, width: 100, height: 30 }, view)).toEqual({ x: -224, y: 0, scale: 1 });
    expect(revealRect({ x: -300, y: 0, scale: 1 }, { x: 100, y: 100, width: 100, height: 30 }, view)).toEqual({ x: -76, y: 0, scale: 1 });
  });
});
