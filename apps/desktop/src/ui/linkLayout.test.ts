import { describe, expect, it } from 'vitest';
import { layoutLinks, linksOut, type LayoutItem, type LayoutLink, type LinkLayout } from './linkLayout';

const items = (...ids: string[]): LayoutItem[] => ids.map((id) => ({ id, width: 100 }));
const options = { labelHeight: 30, gap: 10, lane: 10, columnGap: 50, pad: 20 };
const chain = (...ids: string[]): LayoutLink[] => ids.slice(1).map((to, i) => ({ from: ids[i]!, to }));

/** Points along a path, close together, to check where it goes. */
function trace(d: string): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = [];
  let at = { x: 0, y: 0 };
  for (const [, command, rest] of d.matchAll(/([MLQC])([^MLQC]*)/g)) {
    const n = rest!.trim().split(/[ ,]+/).map(Number);
    if (command === 'M') at = { x: n[0]!, y: n[1]! };
    else if (command === 'L') {
      for (let t = 0; t <= 1; t += 0.02) points.push({ x: at.x + (n[0]! - at.x) * t, y: at.y + (n[1]! - at.y) * t });
      at = { x: n[0]!, y: n[1]! };
    } else if (command === 'Q') {
      const [x1, y1, x, y] = n as [number, number, number, number];
      for (let t = 0; t <= 1; t += 0.05) {
        const s = 1 - t;
        points.push({ x: s * s * at.x + 2 * s * t * x1 + t * t * x, y: s * s * at.y + 2 * s * t * y1 + t * t * y });
      }
      at = { x, y };
    } else {
      const [x1, y1, x2, y2, x, y] = n as [number, number, number, number, number, number];
      for (let t = 0; t <= 1; t += 0.02) {
        const s = 1 - t;
        points.push({ x: s * s * s * at.x + 3 * s * s * t * x1 + 3 * s * t * t * x2 + t * t * t * x, y: s * s * s * at.y + 3 * s * s * t * y1 + 3 * s * t * t * y2 + t * t * t * y });
      }
      at = { x, y };
    }
    points.push(at);
  }
  return points;
}

/** The labels each link passes behind, other than its own two. */
function behind(layout: LinkLayout, height = 30) {
  return layout.links.flatMap((link) =>
    layout.labels
      .filter((label) => label.id !== link.from && label.id !== link.to)
      .filter((label) => trace(link.d).some((p) => p.x > label.x + 0.5 && p.x < label.x + label.width - 0.5 && Math.abs(p.y - label.y) < height / 2 - 0.5))
      .map((label) => `${link.from}>${link.to} behind ${label.id}`),
  );
}

describe('links out', () => {
  it('keeps each link once, in the items’ order, leaving out self-links and unknown files', () => {
    const out = linksOut(items('a', 'b', 'c'), [
      { from: 'a', to: 'c' },
      { from: 'a', to: 'b' },
      { from: 'a', to: 'b' },
      { from: 'a', to: 'a' },
      { from: 'a', to: 'gone' },
    ]);
    expect(out.get('a')).toEqual(['b', 'c']);
    expect(out.get('b')).toEqual([]);
  });
});

describe('link layout', () => {
  it('puts each file one column right of the right-most file that links to it', () => {
    const layout = layoutLinks(
      items('rules', 'guide', 'plan', 'notes'),
      [
        { from: 'rules', to: 'guide' },
        { from: 'rules', to: 'plan' },
        { from: 'guide', to: 'plan' },
        { from: 'guide', to: 'notes' },
        { from: 'plan', to: 'notes' },
      ],
      ['rules'],
      options,
    );
    const at = Object.fromEntries(layout.labels.map((label) => [label.id, label]));
    expect(layout.labels.map((label) => [label.id, label.layer])).toEqual([
      ['rules', 0],
      ['guide', 1],
      ['plan', 2],
      ['notes', 3],
    ]);
    // Each column as wide as its widest label, then the gap.
    expect([at.rules!.x, at.guide!.x, at.plan!.x, at.notes!.x]).toEqual([20, 170, 320, 470]);
    expect(layout.width).toBe(590);
    expect(layout.links.every((link) => link.runs === 'forward')).toBe(true);
    expect(behind(layout)).toEqual([]);
  });

  it('gives a link that skips a column a lane through it, and curves only in the gaps', () => {
    const layout = layoutLinks(items('rules', 'guide', 'plan'), [...chain('rules', 'guide', 'plan'), { from: 'rules', to: 'plan' }], ['rules'], options);
    const skip = layout.links.find((link) => link.from === 'rules' && link.to === 'plan')!;
    // Right edge of rules, a curve across the gap, straight through column 2's lane, a curve into plan.
    expect(skip.d).toMatch(/^M120 [\d.]+ C145 [\d.]+, 145 [\d.]+, 170 [\d.]+ L270 [\d.]+ C295 [\d.]+, 295 [\d.]+, 320 [\d.]+$/);
    const lane = Number(skip.d.split(' ')[7]);
    const guide = layout.labels.find((label) => label.id === 'guide')!;
    expect(Math.abs(lane - guide.y)).toBeGreaterThanOrEqual(15);
    expect(behind(layout)).toEqual([]);
  });

  it('draws a link back right to left, from the file that links, without a loop', () => {
    const layout = layoutLinks(items('rules', 'guide'), [{ from: 'rules', to: 'guide' }, { from: 'guide', to: 'rules' }], ['rules'], options);
    const there = layout.links.find((link) => link.from === 'rules')!;
    const back = layout.links.find((link) => link.from === 'guide')!;
    expect(there.runs).toBe('forward');
    expect(back.runs).toBe('back');
    // The two lines sit apart. The way back leaves guide's left edge and enters rules' right edge.
    expect(there.d).toBe('M120 38 C145 38, 145 38, 170 38');
    expect(back.d).toBe('M170 32 C145 32, 145 32, 120 32');
  });

  it('keeps instruction files first, and links into them count as links back', () => {
    const layout = layoutLinks(items('guide', 'rules', 'notes'), chain('guide', 'notes', 'rules'), ['rules'], options);
    expect(layout.labels.map((label) => [label.id, label.layer])).toEqual([
      ['guide', 0],
      ['rules', 0],
      ['notes', 1],
    ]);
    expect(layout.links.map((link) => [link.from, link.to, link.runs])).toEqual([
      ['guide', 'notes', 'forward'],
      ['notes', 'rules', 'back'],
    ]);
  });

  it('breaks a loop of links at the link that closes it', () => {
    const layout = layoutLinks(items('a', 'b', 'c'), chain('a', 'b', 'c', 'a'), [], options);
    expect(layout.labels.map((label) => label.layer)).toEqual([0, 1, 2]);
    expect(layout.links.filter((link) => link.runs === 'back').map((link) => `${link.from}>${link.to}`)).toEqual(['c>a']);
    expect(behind(layout)).toEqual([]);
  });

  it('moves files on to the next column once a column is full', () => {
    const many = ['one', 'two', 'three', 'four', 'five'];
    const layout = layoutLinks(
      items('rules', ...many),
      many.map((to) => ({ from: 'rules', to })),
      ['rules'],
      { ...options, perColumn: 3 },
    );
    expect(layout.labels.map((label) => label.layer)).toEqual([0, 1, 1, 1, 2, 2]);
    expect(behind(layout)).toEqual([]);
  });

  it('keeps to a few columns, joining files in the same column with a bracket beside it', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `f${i}`);
    const layout = layoutLinks(items(...ids), chain(...ids), ['f0'], { ...options, perColumn: 3 });
    const layers = layout.labels.map((label) => label.layer);
    expect(Math.max(...layers)).toBe(4);
    expect([0, 1, 2, 3, 4].map((at) => layers.filter((layer) => layer === at).length).every((count) => count <= 3)).toBe(true);
    const within = layout.links.find((link) => link.runs === 'within')!;
    const [from, to] = [within.from, within.to].map((id) => layout.labels.find((label) => label.id === id)!);
    expect(from!.layer).toBe(to!.layer);
    // It leaves one label's right edge and enters the other's, turning in the gap beside the column.
    expect(within.d).toMatch(new RegExp(`^M${from!.x + 100} ${from!.y} L[\\d.]+ ${from!.y} Q.* L${to!.x + 100} ${to!.y}$`));
    expect(Math.max(...trace(within.d).map((p) => p.x))).toBeGreaterThan(from!.x + 100);
    expect(layout.links.some((link) => link.runs === 'back')).toBe(true);
    expect(behind(layout)).toEqual([]);
  });

  it('orders a column to keep lines from crossing', () => {
    // a sits above b, so the file a links to should sit above the file b links to.
    const layout = layoutLinks(items('rules', 'a', 'b', 'x', 'y'), [...chain('rules', 'a', 'y'), ...chain('rules', 'b', 'x')], ['rules'], options);
    const y = (id: string) => layout.labels.find((label) => label.id === id)!.y;
    expect(y('a')).toBeLessThan(y('b'));
    expect(y('y')).toBeLessThan(y('x'));
  });

  it('never draws a line behind a label in a tangled web', () => {
    const ids = Array.from({ length: 14 }, (_, i) => `f${i}`);
    const links = ids.flatMap((from, i) => [ids[(i * 3 + 1) % 14]!, ids[(i * 5 + 2) % 14]!, ids[(i + 7) % 14]!].map((to) => ({ from, to })));
    const layout = layoutLinks(
      ids.map((id, i) => ({ id, width: 60 + (i % 4) * 30 })),
      links,
      ['f0', 'f1'],
      options,
    );
    expect(Math.max(...layout.labels.map((label) => label.layer))).toBeGreaterThan(1);
    expect(behind(layout)).toEqual([]);
    expect(layoutLinks(ids.map((id, i) => ({ id, width: 60 + (i % 4) * 30 })), links, ['f0', 'f1'], options)).toEqual(layout);
  });

  it('(the check above sees a line that does cross a label)', () => {
    const label = (id: string, y: number) => ({ id, layer: 0, x: 0, y, width: 50 });
    expect(behind({ labels: [label('a', 15), label('b', 60), label('c', 105)], links: [{ from: 'a', to: 'c', d: 'M25 15 L25 105', runs: 'within' }], width: 50, height: 120 })).toEqual(['a>c behind b']);
  });

  it('handles nothing at all', () => {
    expect(layoutLinks([], [], [], options)).toEqual({ labels: [], links: [], width: 0, height: 0 });
  });
});
