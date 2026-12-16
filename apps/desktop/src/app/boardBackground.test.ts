import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CUSTOM_COLORS, WORKSPACE_BOARD, forgetBackgrounds, normalizeBackgrounds, normalizeCustomColors, readBackground, readCustomColors, saveBackground, saveCustomColors } from './boardBackground';

describe('board backgrounds', () => {
  beforeEach(() => {
    window.localStorage.clear();
    forgetBackgrounds();
  });

  it('keeps one choice per board, and none means off', () => {
    saveBackground(WORKSPACE_BOARD, 'ascii');
    saveBackground('project-a', 'dots');
    forgetBackgrounds();
    expect(readBackground(WORKSPACE_BOARD)).toBe('ascii');
    expect(readBackground('project-a')).toBe('dots');
    expect(readBackground('project-b')).toBe('off');
  });

  it('choosing off forgets the board, and the key goes when nothing is left', () => {
    saveBackground('project-a', 'dots');
    saveBackground('project-a', 'off');
    expect(readBackground('project-a')).toBe('off');
    expect(window.localStorage.getItem('prodometer.boardBackground.v1')).toBeNull();
  });

  it('ignores anything stored that is not a known background', () => {
    expect(normalizeBackgrounds({ a: 'dots', b: 'stars', c: 3, d: 'off' })).toEqual({ a: 'dots' });
    expect(normalizeBackgrounds(['ascii'])).toEqual({});
    expect(normalizeBackgrounds(null)).toEqual({});
  });

  it('keeps the garden with its weather, and reads a plain garden as golden hour', () => {
    expect(normalizeBackgrounds({ a: 'garden:rainy', b: 'garden', c: 'garden:snowy' })).toEqual({ a: 'garden:rainy', b: 'garden:golden' });
    saveBackground('project-a', 'garden:autumn');
    forgetBackgrounds();
    expect(readBackground('project-a')).toBe('garden:autumn');
  });

  it('keeps the garden following the clock, and each scene by name', () => {
    expect(normalizeBackgrounds({ a: 'garden:dynamic', b: 'scene:winter', c: 'scene:pressed', d: 'scene:volcano' })).toEqual({ a: 'garden:dynamic', b: 'scene:winter', c: 'scene:pressed' });
    saveBackground('project-a', 'scene:underwater');
    forgetBackgrounds();
    expect(readBackground('project-a')).toBe('scene:underwater');
  });

  it('keeps the gradient with its colors, and reads a plain gradient as Dawn', () => {
    expect(normalizeBackgrounds({ a: 'gradient:bloom', b: 'gradient', c: 'gradient:neon' })).toEqual({ a: 'gradient:bloom', b: 'gradient:dawn' });
    saveBackground('project-a', 'gradient:lagoon');
    forgetBackgrounds();
    expect(readBackground('project-a')).toBe('gradient:lagoon');
  });

  it('keeps the custom colors of each board, starting from a default', () => {
    expect(readCustomColors('project-a')).toEqual(DEFAULT_CUSTOM_COLORS);
    saveCustomColors('project-a', ['#112233', '#AABBCC', '#445566']);
    forgetBackgrounds();
    expect(readCustomColors('project-a')).toEqual(['#112233', '#aabbcc', '#445566']);
    expect(readCustomColors('project-b')).toEqual(DEFAULT_CUSTOM_COLORS);
  });

  it('ignores custom colors that are not hex, and lists that are too short', () => {
    expect(normalizeCustomColors({ a: ['#112233', 'red', '#445566'], b: ['#112233'], c: 'nope' })).toEqual({ a: ['#112233', '#445566'] });
    expect(normalizeCustomColors({ a: Array(9).fill('#000000') }).a).toHaveLength(6);
  });
});
