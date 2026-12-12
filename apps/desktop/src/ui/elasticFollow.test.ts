import { describe, expect, it } from 'vitest';
import { FOLLOW_FEEL, SETTLE_FEEL, omegaFor, springStep, type SpringState } from './elasticFollow';

/** Runs a spring toward `target` for `seconds` and returns where it was at each step. */
function run(target: number, omega: number, zeta: number, seconds: number, start: SpringState = { x: 0, v: 0 }): number[] {
  const dt = 1 / 120;
  const path: number[] = [];
  let state = start;
  for (let t = 0; t < seconds; t += dt) {
    state = springStep(state, target, omega, zeta, dt);
    path.push(state.x);
  }
  return path;
}

describe('springStep', () => {
  it('settles on its target', () => {
    const path = run(100, FOLLOW_FEEL.omega, FOLLOW_FEEL.zeta, 2);
    expect(path.at(-1)).toBeCloseTo(100, 1);
  });

  it('overshoots slightly when the feel is elastic', () => {
    const peak = Math.max(...run(100, FOLLOW_FEEL.omega, FOLLOW_FEEL.zeta, 2));
    expect(peak).toBeGreaterThan(100);
    // A slight bounce, not a wobble: well under a fifth of the distance.
    expect(peak).toBeLessThan(120);
  });

  it('does not overshoot once the drag has ended, and is home well within a drop animation', () => {
    const path = run(100, SETTLE_FEEL.omega, SETTLE_FEEL.zeta, 0.5);
    expect(Math.max(...path)).toBeLessThanOrEqual(100.0001);
    // The drop takes 240ms; at that point it is within a pixel and a bit of 100.
    expect(path[Math.round(0.24 * 120)]).toBeGreaterThan(98);
  });
});

describe('omegaFor', () => {
  it('makes each following item slacker than the one before', () => {
    const omegas = [0, 1, 2, 3].map((index) => omegaFor(FOLLOW_FEEL, index));
    expect(omegas[0]).toBe(FOLLOW_FEEL.omega);
    for (let i = 1; i < omegas.length; i++) expect(omegas[i]).toBeLessThan(omegas[i - 1] as number);
  });

  it('lags later items further behind a steady pull', () => {
    // After 80ms of chasing a target at 100, the first item is further along than the third.
    const at = (index: number) => run(100, omegaFor(FOLLOW_FEEL, index), FOLLOW_FEEL.zeta, 0.08).at(-1) as number;
    expect(at(0)).toBeGreaterThan(at(2));
  });
});
