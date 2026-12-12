import { describe, expect, it } from 'vitest';
import { parseRoute } from '../app/router';
import { suggestKey, unusedColor } from '../features/projects/ProjectForm';
import { PROJECT_COLORS } from '../domain/types';
import { diffLines, diffSummary } from './diff';
import { dueLabel, formatHours, formatMoney, parseMoney, timeAgo } from './format';

const NOON = new Date(2026, 11, 9, 12, 0, 0).getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('diffLines', () => {
  it('marks added and removed lines and keeps the rest', () => {
    const diff = diffLines('a\nb\nc', 'a\nc\nd');
    expect(diff).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'remove', text: 'b' },
      { kind: 'same', text: 'c' },
      { kind: 'add', text: 'd' },
    ]);
    expect(diffSummary(diff)).toBe('1 line added, 1 line removed');
  });

  it('handles empty sides and identical text', () => {
    expect(diffLines('', 'x\ny').map((l) => l.kind)).toEqual(['add', 'add']);
    expect(diffLines('x', '').map((l) => l.kind)).toEqual(['remove']);
    expect(diffSummary(diffLines('same\ntext', 'same\r\ntext'))).toBe('No change');
  });
});

describe('formatting', () => {
  it('states elapsed time plainly', () => {
    expect(timeAgo(NOON - 20_000, NOON)).toBe('just now');
    expect(timeAgo(NOON - 20 * MINUTE, NOON)).toBe('20 min ago');
    expect(timeAgo(NOON - 3 * HOUR, NOON)).toBe('3 h ago');
    expect(timeAgo(NOON - 30 * HOUR, NOON)).toBe('yesterday');
    expect(timeAgo(NOON - 6 * 24 * HOUR, NOON)).toBe('6 days ago');
    expect(timeAgo(NOON - 400 * 24 * HOUR, NOON)).toBe('4 Nov 2025');
  });

  it('labels due dates relative to today', () => {
    expect(dueLabel('2026-12-07', NOON)).toEqual({ text: 'Overdue 2d', overdue: true, soon: false });
    expect(dueLabel('2026-12-09', NOON).text).toBe('Due today');
    expect(dueLabel('2026-12-12', NOON).text).toBe('Due in 3d');
    expect(dueLabel('2027-01-20', NOON).text).toBe('Due 20 Jan 2027');
  });

  it('reads and writes money in minor units without floating point drift', () => {
    expect(parseMoney('1,200.50')).toBe(120_050);
    expect(parseMoney('0.1')).toBe(10);
    expect(parseMoney('19.99')).toBe(1_999);
    expect(parseMoney('12.345')).toBeNull();
    expect(parseMoney('-5')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
    expect(formatMoney(1_200_000, 'USD')).toMatch(/12,000$/);
    expect(formatMoney(1_999, 'USD')).toMatch(/19\.99$/);
    expect(formatHours(28_000)).toBe('280 h');
    expect(formatHours(1_250)).toBe('12.5 h');
  });
});

describe('routing', () => {
  it('splits a hash into path segments and query', () => {
    const route = parseRoute('#/projects/abc/tasks?task=t1&new=task');
    expect(route.segments).toEqual(['projects', 'abc', 'tasks']);
    expect(route.query.get('task')).toBe('t1');
    expect(parseRoute('').segments).toEqual([]);
    expect(parseRoute('#/').segments).toEqual([]);
  });
});

describe('suggestKey', () => {
  it('suggests a valid key from a project name', () => {
    expect(suggestKey('Parcel Atlas')).toBe('PA');
    expect(suggestKey('Atlas')).toBe('ATLAS');
    expect(suggestKey('  outage-desk  v2 ')).toBe('ODV');
    expect(suggestKey('3D Viewer')).toBe('DVIEWER');
    expect(suggestKey('')).toBe('');
  });
});

describe('unusedColor', () => {
  it('picks among the folder colours no project has, by the roll, and among all of them once every colour is taken', () => {
    // Free after blue and green: teal, yellow, orange, red, pink, purple, grey.
    const taken = ['blue', 'green'] as const;
    expect(unusedColor(taken, 0)).toBe('teal');
    expect(unusedColor(taken, 0.5)).toBe('red');
    expect(unusedColor(taken, 0.999)).toBe('grey');
    for (let i = 0; i < 50; i++) expect(taken).not.toContain(unusedColor(taken, Math.random()));
    expect(unusedColor([], 0)).toBe('blue');
    expect(unusedColor(PROJECT_COLORS.filter((c) => c !== 'grey'), 0.7)).toBe('grey');
    // All nine taken: blue, teal, green, yellow, orange, red, pink, purple, grey.
    expect(unusedColor([...PROJECT_COLORS], 0)).toBe('blue');
    expect(unusedColor([...PROJECT_COLORS], 0.5)).toBe('orange');
    expect(unusedColor([...PROJECT_COLORS, 'teal'], 0.999)).toBe('grey');
  });
});
