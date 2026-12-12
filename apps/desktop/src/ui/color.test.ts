import { describe, expect, it } from 'vitest';
import { hexToHsv, hsvToHex, normalizeHex } from './color';

describe('hex colors', () => {
  it('reads hex with or without the hash, long or short, and nothing else', () => {
    expect(normalizeHex('#7F8CF0')).toBe('#7f8cf0');
    expect(normalizeHex('7f8cf0')).toBe('#7f8cf0');
    expect(normalizeHex(' #abc ')).toBe('#aabbcc');
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex('rgb(1, 2, 3)')).toBeNull();
  });

  it('turns hex into hue, saturation and brightness and back', () => {
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
    expect(hsvToHex({ h: 120, s: 1, v: 1 })).toBe('#00ff00');
    expect(hsvToHex({ h: 0, s: 0, v: 1 })).toBe('#ffffff');
    for (const hex of ['#7f8cf0', '#f59ad6', '#1fb89a', '#151515', '#f7a35b']) expect(hsvToHex(hexToHsv(hex))).toBe(hex);
  });
});
