import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, OVERVIEW_WIDGETS, canMove, forgetLayouts, moveWidget, normalizeLayout, readLayout, saveLayout, setWidget } from './overviewLayout';

const ids = (layout: readonly { id: string }[]) => layout.map((item) => item.id);

afterEach(() => {
  window.localStorage.clear();
  forgetLayouts();
});

describe('normalizeLayout', () => {
  it('names every section once, dropping unknown names and repeats and adding missing ones at the end', () => {
    const layout = normalizeLayout([
      { id: 'value', size: 'half', hidden: true },
      { id: 'nonsense', size: 'full', hidden: false },
      { id: 'value', size: 'full', hidden: false },
      { id: 'agents', size: 'weird', hidden: 'yes' },
      'not an object',
    ]);
    expect(ids(layout)).toEqual(['value', 'agents', 'projects', 'due', 'inbox', 'activity']);
    expect(layout[0]).toEqual({ id: 'value', size: 'half', hidden: true });
    expect(layout[1]).toEqual({ id: 'agents', size: 'full', hidden: false });
    expect(new Set(ids(layout))).toEqual(new Set(OVERVIEW_WIDGETS));
  });

  it('gives the default for anything that is not a list', () => {
    expect(normalizeLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(normalizeLayout({ projects: true })).toEqual(DEFAULT_LAYOUT);
  });
});

describe('moveWidget', () => {
  it('moves one place among the shown sections, stepping over hidden ones', () => {
    const layout = setWidget(DEFAULT_LAYOUT, 'due', { hidden: true });
    expect(ids(moveWidget(layout, 'inbox', -1))).toEqual(['inbox', 'projects', 'due', 'agents', 'activity', 'value']);
    expect(ids(moveWidget(layout, 'projects', 1))).toEqual(['due', 'inbox', 'projects', 'agents', 'activity', 'value']);
  });

  it('stays put at either end and says so', () => {
    expect(moveWidget(DEFAULT_LAYOUT, 'projects', -1)).toBe(DEFAULT_LAYOUT);
    expect(canMove(DEFAULT_LAYOUT, 'projects', -1)).toBe(false);
    expect(canMove(DEFAULT_LAYOUT, 'value', 1)).toBe(false);
    const lastShownHiddenAfter = setWidget(DEFAULT_LAYOUT, 'value', { hidden: true });
    expect(canMove(lastShownHiddenAfter, 'activity', 1)).toBe(false);
  });
});

describe('storage', () => {
  it('keeps one layout per workspace and forgets nothing on a fresh read', () => {
    saveLayout('ws-a', setWidget(DEFAULT_LAYOUT, 'agents', { hidden: true }));
    forgetLayouts();
    expect(readLayout('ws-a').find((item) => item.id === 'agents')?.hidden).toBe(true);
    expect(readLayout('ws-b')).toEqual(DEFAULT_LAYOUT);
  });

  it('stores nothing for the default layout', () => {
    saveLayout('ws-a', setWidget(DEFAULT_LAYOUT, 'agents', { hidden: true }));
    expect(window.localStorage.length).toBe(1);
    saveLayout('ws-a', DEFAULT_LAYOUT);
    expect(window.localStorage.length).toBe(0);
  });

  it('reads an unreadable value as the default', () => {
    window.localStorage.setItem('prodometer.overview.v1.ws-a', '{not json');
    expect(readLayout('ws-a')).toEqual(DEFAULT_LAYOUT);
  });
});
