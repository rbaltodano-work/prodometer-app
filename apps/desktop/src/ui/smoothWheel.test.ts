import { describe, expect, it } from 'vitest';
import { clampScroll, easeToward, isNotchedWheel, wheelPixels, type WheelLike } from './smoothWheel';

const wheel = (overrides: Partial<WheelLike>): WheelLike => ({
  deltaX: 0,
  deltaY: 100,
  deltaMode: 0,
  ctrlKey: false,
  shiftKey: false,
  ...overrides,
});

describe('isNotchedWheel', () => {
  it('takes a whole 100px vertical step for a wheel notch', () => {
    expect(isNotchedWheel(wheel({}))).toBe(true);
    expect(isNotchedWheel(wheel({ deltaY: -100 }))).toBe(true);
  });

  it('takes line and page steps for a wheel notch', () => {
    expect(isNotchedWheel(wheel({ deltaMode: 1, deltaY: 3 }))).toBe(true);
    expect(isNotchedWheel(wheel({ deltaMode: 2, deltaY: 1 }))).toBe(true);
  });

  it('leaves trackpad steps to the browser', () => {
    expect(isNotchedWheel(wheel({ deltaY: 4 }))).toBe(false);
    expect(isNotchedWheel(wheel({ deltaY: 62.5 }))).toBe(false);
    expect(isNotchedWheel(wheel({ deltaX: 2 }))).toBe(false);
  });

  it('leaves zooming and sideways scrolling to the browser', () => {
    expect(isNotchedWheel(wheel({ ctrlKey: true }))).toBe(false);
    expect(isNotchedWheel(wheel({ shiftKey: true }))).toBe(false);
    expect(isNotchedWheel(wheel({ deltaY: 0, deltaX: 100 }))).toBe(false);
  });
});

describe('wheelPixels', () => {
  it('turns lines and pages into pixels', () => {
    expect(wheelPixels(wheel({}), 20, 600)).toBe(100);
    expect(wheelPixels(wheel({ deltaMode: 1, deltaY: 3 }), 20, 600)).toBe(60);
    expect(wheelPixels(wheel({ deltaMode: 2, deltaY: -1 }), 20, 600)).toBe(-600);
  });
});

describe('easeToward', () => {
  /** Eases from 0 to `target` in 60 frames a second for `millis`, returning each frame's position. */
  function run(target: number, duration: number, millis: number, frame = 1000 / 60): number[] {
    const path: number[] = [];
    let position = 0;
    for (let t = 0; t < millis; t += frame) {
      position = easeToward(position, target, frame, duration);
      path.push(position);
    }
    return path;
  }

  it('starts briskly and lands softly, without passing the target', () => {
    const path = run(300, 380, 800);
    const steps = path.map((value, index) => value - (path[index - 1] ?? 0));
    expect(steps[0]).toBeGreaterThan(steps[10]!);
    expect(Math.max(...path)).toBeLessThanOrEqual(300);
    expect(path.at(-1)).toBe(300);
  });

  it('is nearly there after the duration, whatever the frame rate', () => {
    const at60 = run(300, 380, 380).at(-1)!;
    const at144 = run(300, 380, 380, 1000 / 144).at(-1)!;
    expect(at60).toBeGreaterThan(290);
    expect(Math.abs(at60 - at144)).toBeLessThan(3);
  });

  it('jumps straight there when motion is turned off', () => {
    expect(easeToward(0, 300, 16, 0)).toBe(300);
  });
});

describe('clampScroll', () => {
  it('keeps the target within the scrollable range', () => {
    expect(clampScroll(-40, 500)).toBe(0);
    expect(clampScroll(620, 500)).toBe(500);
    expect(clampScroll(200, 500)).toBe(200);
    expect(clampScroll(200, -10)).toBe(0);
  });
});
