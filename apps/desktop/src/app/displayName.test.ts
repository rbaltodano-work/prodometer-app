import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_DISPLAY_NAME, DISPLAY_NAME_MAX, cleanName, forgetDisplayName, greetingFor, readDisplayName, saveDisplayName } from './displayName';

afterEach(() => {
  window.localStorage.clear();
  forgetDisplayName();
});

describe('greetingFor', () => {
  it('says morning from 5:00, afternoon from 12:00 and evening from 18:00 until 4:59', () => {
    expect(greetingFor(4)).toBe('Good evening');
    expect(greetingFor(5)).toBe('Good morning');
    expect(greetingFor(11)).toBe('Good morning');
    expect(greetingFor(12)).toBe('Good afternoon');
    expect(greetingFor(17)).toBe('Good afternoon');
    expect(greetingFor(18)).toBe('Good evening');
    expect(greetingFor(0)).toBe('Good evening');
  });
});

describe('display name', () => {
  it('is the default until one is saved', () => {
    expect(readDisplayName()).toBe(DEFAULT_DISPLAY_NAME);
    saveDisplayName('Sam');
    expect(readDisplayName()).toBe('Sam');
  });

  it('keeps a name cleared to nothing as nothing, not the default', () => {
    saveDisplayName('   ');
    expect(readDisplayName()).toBe('');
  });

  it('stores nothing when the name is the default', () => {
    saveDisplayName('Sam');
    saveDisplayName(DEFAULT_DISPLAY_NAME);
    expect(window.localStorage.length).toBe(0);
  });

  it('collapses spaces and cuts a long name', () => {
    expect(cleanName('  Sam   Lee ')).toBe('Sam Lee');
    expect(cleanName('x'.repeat(DISPLAY_NAME_MAX + 10))).toHaveLength(DISPLAY_NAME_MAX);
  });
});
