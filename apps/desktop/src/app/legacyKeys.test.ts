import { beforeEach, describe, expect, it } from 'vitest';
import { moveLegacyKeys } from './legacyKeys';

describe('moveLegacyKeys', () => {
  beforeEach(() => window.localStorage.clear());

  it('moves values saved under the old name', () => {
    window.localStorage.setItem('houston.theme', 'dark');
    window.localStorage.setItem('houston.workspace.v1.w1', '{"a":1}');
    moveLegacyKeys(window.localStorage);
    expect(window.localStorage.getItem('prodometer.theme')).toBe('dark');
    expect(window.localStorage.getItem('prodometer.workspace.v1.w1')).toBe('{"a":1}');
    expect(window.localStorage.getItem('houston.theme')).toBeNull();
    expect(window.localStorage.getItem('houston.workspace.v1.w1')).toBeNull();
  });

  it('keeps a value already saved under the new name', () => {
    window.localStorage.setItem('houston.theme', 'dark');
    window.localStorage.setItem('prodometer.theme', 'light');
    moveLegacyKeys(window.localStorage);
    expect(window.localStorage.getItem('prodometer.theme')).toBe('light');
    expect(window.localStorage.getItem('houston.theme')).toBeNull();
  });

  it('leaves unrelated keys alone', () => {
    window.localStorage.setItem('other.thing', 'x');
    moveLegacyKeys(window.localStorage);
    expect(window.localStorage.getItem('other.thing')).toBe('x');
  });
});
