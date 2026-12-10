import { afterEach, describe, expect, it } from 'vitest';
import { moveTo } from '../ui/ReorderList';
import { arrange, forgetOrders, normalizeOrder, readOrder, saveOrder } from './sidebarOrder';

afterEach(() => {
  window.localStorage.clear();
  forgetOrders();
});

describe('arrange', () => {
  const id = (s: string) => s;

  it('puts named items first, in the order named, and the rest after in their own order', () => {
    expect(arrange(['a', 'b', 'c', 'd'], ['c', 'a'], id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('skips names with no item', () => {
    expect(arrange(['a', 'b'], ['gone', 'b'], id)).toEqual(['b', 'a']);
  });

  it('leaves the order alone when nothing is named', () => {
    expect(arrange(['b', 'a'], [], id)).toEqual(['b', 'a']);
  });
});

describe('moveTo', () => {
  it('moves an item to a place counted without it', () => {
    expect(moveTo(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveTo(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveTo(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the place within the list and ignores an unknown item', () => {
    expect(moveTo(['a', 'b'], 'a', 9)).toEqual(['b', 'a']);
    expect(moveTo(['a', 'b'], 'x', 0)).toEqual(['a', 'b']);
  });
});

describe('stored order', () => {
  it('keeps only distinct strings', () => {
    expect(normalizeOrder({ pages: ['tasks', 'tasks', 3, ''], projects: 'x' })).toEqual({ pages: ['tasks', ''], projects: [] });
    expect(normalizeOrder(null)).toEqual({ pages: [], projects: [] });
  });

  it('is kept per workspace and survives a fresh read', () => {
    saveOrder('w1', { pages: ['tasks', ''], projects: ['p2', 'p1'] });
    forgetOrders();
    expect(readOrder('w1')).toEqual({ pages: ['tasks', ''], projects: ['p2', 'p1'] });
    expect(readOrder('w2')).toEqual({ pages: [], projects: [] });
  });

  it('reads unreadable storage as the usual order', () => {
    window.localStorage.setItem('prodometer.sidebar.v1.w1', '{not json');
    expect(readOrder('w1')).toEqual({ pages: [], projects: [] });
  });
});
