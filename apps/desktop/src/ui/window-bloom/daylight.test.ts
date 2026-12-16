import { describe, expect, it } from 'vitest';
import { PRESETS } from './constants';
import { daylight, hourOf, mixHex } from './daylight';

describe('the garden following the clock', () => {
  it('is the midnight sky in the middle of the night', () => {
    const night = daylight(2);
    expect(night.skyTopColor).toBe(PRESETS.midnight.skyTopColor);
    expect(night.flowerBrightness).toBeCloseTo(PRESETS.midnight.flowerBrightness);
  });

  it('is golden hour at half past six in the evening, with the sun on the right', () => {
    const evening = daylight(18.5);
    expect(evening.skyTopColor).toBe(PRESETS.golden.skyTopColor);
    expect(evening.sun).toBeCloseTo(PRESETS.golden.sun);
    expect(evening.sunShift).toBeGreaterThan(0.9);
  });

  it('moves the sun from the left in the morning to the right in the evening', () => {
    expect(daylight(7).sunShift!).toBeLessThan(daylight(12.5).sunShift!);
    expect(daylight(12.5).sunShift!).toBeLessThan(daylight(17).sunShift!);
  });

  it('changes a little at a time, without jumps in the light', () => {
    for (let minute = 0; minute < 24 * 60; minute++) {
      const a = daylight(minute / 60);
      const b = daylight((minute + 1) / 60);
      expect(Math.abs((a.sun ?? 0) - (b.sun ?? 0))).toBeLessThan(0.03);
      expect(Math.abs((a.flowerBrightness ?? 1) - (b.flowerBrightness ?? 1))).toBeLessThan(0.03);
    }
  });

  it('swaps moon for sun only while neither is showing', () => {
    expect(daylight(5.5).sun).toBeCloseTo(0);
    expect(daylight(21).sun).toBeCloseTo(0);
  });

  it('reads the hour from the local clock and wraps past midnight', () => {
    expect(hourOf(new Date(2026, 0, 1, 18, 30))).toBeCloseTo(18.5);
    expect(daylight(26)).toEqual(daylight(2));
  });

  it('mixes colours in their sRGB values', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#f00', '#00f', 0)).toBe('#ff0000');
  });
});
