import { describe, expect, it } from 'vitest';
import type { RepositoryDiffLine } from '../domain/types';
import { highlight, isLine, lineTarget, linesLabel, splitRows } from './diffRows';

const ctx = (text: string, o: number, n: number): RepositoryDiffLine => ({ kind: 'context', text, oldLine: o, newLine: n });
const del = (text: string, o: number): RepositoryDiffLine => ({ kind: 'removed', text, oldLine: o, newLine: null });
const add = (text: string, n: number): RepositoryDiffLine => ({ kind: 'added', text, oldLine: null, newLine: n });

describe('splitRows', () => {
  it('puts unchanged lines on both sides and pairs each removed run with the added run after it', () => {
    const rows = splitRows([ctx('a', 1, 1), del('b', 2), del('c', 3), add('B', 2), ctx('d', 4, 3), add('e', 4)]);
    expect(rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([
      ['a', 'a'],
      ['b', 'B'],
      ['c', null],
      ['d', 'd'],
      [null, 'e'],
    ]);
  });

  it('does not pair added lines with removed lines that come after them', () => {
    expect(splitRows([add('x', 1), del('y', 1)]).map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([
      [null, 'x'],
      ['y', null],
    ]);
  });
});

describe('highlight', () => {
  it('marks every occurrence, case ignored', () => {
    expect(highlight('Area and area', 'AREA')).toEqual([
      { text: 'Area', match: true },
      { text: ' and ', match: false },
      { text: 'area', match: true },
    ]);
    expect(highlight('text', '')).toEqual([{ text: 'text', match: false }]);
  });
});

describe('line targets', () => {
  it('counts removed lines before the change and the rest after it', () => {
    expect(lineTarget(del('b', 7))).toEqual({ side: 'old', number: 7 });
    expect(lineTarget(ctx('a', 3, 4))).toEqual({ side: 'new', number: 4 });
    expect(isLine(ctx('a', 3, 4), 'old', 3)).toBe(true);
    expect(isLine(add('x', 3), 'old', 3)).toBe(false);
    expect(linesLabel(2, 2)).toBe('line 2');
    expect(linesLabel(2, 5)).toBe('lines 2–5');
  });
});
