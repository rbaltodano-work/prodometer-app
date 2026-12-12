import { describe, expect, it } from 'vitest';
import { MIN_RATIO, ResolutionGovernor, START_PIXELS, startRatio } from './pace';

const HZ60 = 1000 / 60;
const HZ144 = 1000 / 144;

/** Feeds `count` frames that each cost `costAt1` ms per million pixels at ratio 1 on a 1000×1000 box. */
function run(governor: ResolutionGovernor, costPerMegapixel: number, count: number, interval = HZ60, from = 0) {
  let now = from;
  for (let i = 0; i < count; i++) {
    const pixels = (1000 * governor.ratio) ** 2 / 1e6;
    governor.sample(costPerMegapixel * pixels, interval, now);
    now += interval;
  }
  return now;
}

describe('the garden’s resolution governor', () => {
  it('starts within the starting pixel budget, never sharper than the screen allows', () => {
    const big = startRatio(1920, 1080, 2);
    expect(1920 * big * 1080 * big).toBeLessThanOrEqual(START_PIXELS);
    expect(startRatio(3840, 2160, 2)).toBe(MIN_RATIO);
    expect(startRatio(400, 300, 1.25)).toBe(1.25);
    expect(startRatio(100_000, 100_000, 2)).toBe(MIN_RATIO);
  });

  it('gives the garden three quarters of a display frame, from 144 Hz to 60 Hz', () => {
    expect(ResolutionGovernor.budget(HZ60)).toBeCloseTo(12.5, 1);
    expect(ResolutionGovernor.budget(HZ144)).toBeCloseTo(5.21, 1);
    expect(ResolutionGovernor.budget(1000 / 30)).toBeCloseTo(12.5, 1);
  });

  it('steps down at once when frames run well over budget, and lands inside it', () => {
    const governor = new ResolutionGovernor(2, 2);
    // 6 ms a megapixel: 24 ms at ratio 2 on this box, far over 12.5.
    run(governor, 6, 12);
    const cost = 6 * (1000 * governor.ratio) ** 2 / 1e6;
    expect(governor.ratio).toBeLessThan(2);
    expect(cost).toBeLessThanOrEqual(ResolutionGovernor.budget(HZ60));
  });

  it('climbs back slowly when there is room, and stops at the sharpest allowed', () => {
    const governor = new ResolutionGovernor(0.8, 1.5);
    let now = run(governor, 1, 30);
    const afterOne = governor.ratio;
    expect(afterOne).toBeGreaterThan(0.8);
    expect(afterOne).toBeLessThanOrEqual(0.8 * 1.25);
    now = run(governor, 1, 600, HZ60, now);
    expect(governor.ratio).toBe(1.5);
  });

  it('holds steady when frames sit inside the budget', () => {
    const governor = new ResolutionGovernor(1, 2);
    // 9 ms at ratio 1: under 12.5, and too close to it to climb.
    run(governor, 9, 200);
    const settled = governor.ratio;
    run(governor, 9, 200, HZ60, 10_000);
    expect(governor.ratio).toBe(settled);
    expect(9 * settled ** 2).toBeLessThanOrEqual(ResolutionGovernor.budget(HZ60));
  });

  it('a faster display gets a smaller budget, so a lower resolution', () => {
    const at60 = new ResolutionGovernor(1, 2);
    const at144 = new ResolutionGovernor(1, 2);
    run(at60, 4, 300, HZ60);
    run(at144, 4, 300, HZ144);
    expect(at144.ratio).toBeLessThan(at60.ratio);
    expect(4 * at144.ratio ** 2).toBeLessThanOrEqual(ResolutionGovernor.budget(HZ144));
  });

  it('never goes below three quarters of a CSS pixel, however slow the GPU', () => {
    const governor = new ResolutionGovernor(1, 2);
    run(governor, 500, 100);
    expect(governor.ratio).toBe(MIN_RATIO);
  });

  it('drops to a new, lower ceiling at once', () => {
    const governor = new ResolutionGovernor(2, 2);
    governor.setMaxRatio(1.25);
    expect(governor.ratio).toBe(1.25);
  });
});
