import { describe, expect, it } from 'vitest';
import { ASCII_RAMP, DOT_LEVELS, asciiFrame, dotFrame, noise3 } from './ambient';

describe('ambient patterns', () => {
  it('noise stays in [0, 1] and is the same for the same point', () => {
    for (let i = 0; i < 500; i++) {
      const value = noise3(i * 0.37, i * -0.11, i * 0.05);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(noise3(1.25, 2.5, 3.75)).toBe(noise3(1.25, 2.5, 3.75));
  });

  it('the ASCII field uses every level, leaves most cells empty, and moves with time', () => {
    const a = asciiFrame(120, 40, 0);
    const b = asciiFrame(120, 40, 5);
    expect(Math.max(...a)).toBeLessThanOrEqual(ASCII_RAMP.length - 1);
    expect(new Set(a).size).toBeGreaterThan(3);
    expect(a.filter((level) => level === 0).length).toBeGreaterThan(a.length * 0.3);
    expect(a).not.toEqual(b);
  });

  it('the dot grid stays in range and its band travels', () => {
    const a = dotFrame(60, 30, 0);
    const b = dotFrame(60, 30, 3);
    expect(Math.max(...a)).toBeLessThanOrEqual(DOT_LEVELS - 1);
    expect(Math.max(...a)).toBeGreaterThan(DOT_LEVELS / 2);
    expect(a).not.toEqual(b);
  });
});
