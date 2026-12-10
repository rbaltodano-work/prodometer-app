import { describe, expect, it } from 'vitest';
import { layoutGraph } from './commitGraph';

const c = (hash: string, ...parents: string[]) => ({ hash, parents });

describe('layoutGraph', () => {
  it('draws a straight history in one lane', () => {
    const { rows, width } = layoutGraph([c('c', 'b'), c('b', 'a'), c('a')]);
    expect(width).toBe(1);
    expect(rows.map((r) => [r.lane, r.up, r.down, r.mainline])).toEqual([
      [0, false, true, true],
      [0, true, true, true],
      [0, true, false, true],
    ]);
    expect(rows.every((r) => r.color === 0 && r.joins.length === 0 && r.forks.length === 0 && r.through.length === 0)).toBe(true);
  });

  it('opens a lane at a merge and closes it where the branch started', () => {
    // m merges s2 into b; the side branch s1, s2 started from a.
    const { rows, width } = layoutGraph([c('m', 'b', 's2'), c('s2', 's1'), c('s1', 'a'), c('b', 'a'), c('a')]);
    expect(width).toBe(2);
    const [m, s2, s1, b, a] = rows;
    expect(m).toMatchObject({ lane: 0, color: 0, forks: [{ lane: 1, color: 1 }], mainline: true });
    expect(s2).toMatchObject({ lane: 1, color: 1, up: true, through: [{ lane: 0, color: 0 }], mainline: false });
    expect(s1).toMatchObject({ lane: 1, color: 1, through: [{ lane: 0, color: 0 }], mainline: false });
    expect(b).toMatchObject({ lane: 0, through: [{ lane: 1, color: 1 }], mainline: true });
    expect(a).toMatchObject({ lane: 0, joins: [{ lane: 1, color: 1 }], through: [], down: false });
  });

  it('gives each later branch its own colour and reuses freed lanes', () => {
    const { rows, width } = layoutGraph([
      c('m2', 'm1', 'y'), c('y', 'm1'),
      c('m1', 'a', 'x'), c('x', 'a'),
      c('a'),
    ]);
    expect(width).toBe(2);
    expect(rows[0]!.forks).toEqual([{ lane: 1, color: 1 }]);
    expect(rows[1]).toMatchObject({ lane: 1, color: 1 });
    expect(rows[2]).toMatchObject({ lane: 0, joins: [{ lane: 1, color: 1 }], forks: [{ lane: 1, color: 2 }] });
    expect(rows[3]).toMatchObject({ lane: 1, color: 2 });
  });

  it('joins a merge into a lane already waiting for that parent', () => {
    // Both t and m lead to p: m's second parent joins t's lane instead of opening one.
    const { rows } = layoutGraph([c('t', 'p'), c('m', 'q', 'p'), c('q', 'p'), c('p')]);
    expect(rows[0]).toMatchObject({ lane: 0, color: 0 });
    expect(rows[1]).toMatchObject({ lane: 1, up: false, forks: [{ lane: 0, color: 0 }] });
    expect(rows[3]).toMatchObject({ lane: 0, joins: [{ lane: 1, color: 1 }] });
  });

  it('keeps going down when a parent is beyond the commits read', () => {
    const { rows } = layoutGraph([c('b', 'a')]);
    expect(rows[0]).toMatchObject({ down: true, mainline: true });
    expect(layoutGraph([]).rows).toEqual([]);
  });
});
