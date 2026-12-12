import { describe, expect, it } from 'vitest';
import { WorkGovernor } from './pace';

const HZ60 = 1000 / 60;
const HZ144 = 1000 / 144;

/** Feeds `count` frames: `whole` ms each while frames are whole, `spread` ms while they are spread. */
function run(governor: WorkGovernor, whole: number, spread: number, count: number, interval = HZ60, from = 0) {
  let now = from;
  for (let i = 0; i < count; i++) {
    governor.sample(governor.spread ? spread : whole, interval, now);
    now += interval;
  }
  return now;
}

describe('the garden’s work governor', () => {
  it('gives the garden three quarters of a display frame, from 144 Hz to 60 Hz', () => {
    expect(WorkGovernor.budget(HZ60)).toBeCloseTo(12.5, 1);
    expect(WorkGovernor.budget(HZ144)).toBeCloseTo(5.21, 1);
    expect(WorkGovernor.budget(1000 / 30)).toBeCloseTo(12.5, 1);
  });

  it('keeps whole frames on a GPU that has time to spare', () => {
    const governor = new WorkGovernor();
    run(governor, 6, 3, 600);
    expect(governor.spread).toBe(false);
  });

  it('spreads the work at once when frames run well over budget', () => {
    const governor = new WorkGovernor();
    run(governor, 25, 13, 10);
    expect(governor.spread).toBe(true);
  });

  it('spreads the work when slow frames pass the budget, even if typical ones do not', () => {
    const governor = new WorkGovernor();
    let now = 0;
    for (let i = 0; i < 200; i++) {
      governor.sample(i % 5 === 0 ? 14 : 11, HZ60, now);
      now += HZ60;
    }
    expect(governor.spread).toBe(true);
  });

  it('goes back to whole frames only when two spread frames fit, and not straight away', () => {
    const governor = new WorkGovernor();
    let now = run(governor, 20, 10, 60);
    expect(governor.spread).toBe(true);
    // Two spread frames would not fit: stays spread.
    now = run(governor, 20, 7, 600, HZ60, now);
    expect(governor.spread).toBe(true);
    // The GPU frees up (another tab closed): two spread frames now fit with room to spare.
    run(governor, 9, 4, 600, HZ60, now);
    expect(governor.spread).toBe(false);
  });

  it('does not flip back and forth at the edge', () => {
    const governor = new WorkGovernor();
    let changes = 0;
    let now = 0;
    for (let i = 0; i < 3000; i++) {
      if (governor.sample(governor.spread ? 6.5 : 13, HZ60, now)) changes++;
      now += HZ60;
    }
    expect(changes).toBe(1);
  });
});
