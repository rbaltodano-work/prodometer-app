import { describe, expect, it } from 'vitest';
import { curve, layoutTree, linksOut, type TreeItem } from './linkTree';

const items = (...ids: string[]): TreeItem[] => ids.map((id) => ({ id, width: 100 }));
const options = { row: 40, pad: 20, gap: 50, height: 30 };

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

describe('link tree', () => {
  it('hangs each file from the first file that reaches it, column by column', () => {
    // rules → guide, plan; guide → plan, notes; plan → notes. Breadth first: notes hangs from guide.
    const tree = layoutTree(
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
    const at = Object.fromEntries(tree.placed.map((p) => [p.id, p]));
    expect(tree.placed.map((p) => p.id)).toEqual(['rules', 'guide', 'notes', 'plan']);
    expect([at.rules!.parent, at.guide!.parent, at.plan!.parent, at.notes!.parent]).toEqual([undefined, 'rules', 'rules', 'guide']);
    expect([at.rules!.depth, at.guide!.depth, at.notes!.depth]).toEqual([0, 1, 2]);
    // Columns: each as wide as its widest label, then the gap.
    expect([at.rules!.x, at.guide!.x, at.notes!.x]).toEqual([20, 170, 320]);
    // Leaves get rows; a file sits at the middle of what hangs from it.
    expect([at.notes!.y, at.plan!.y]).toEqual([35, 75]);
    expect(at.guide!.y).toBe(35);
    expect(at.rules!.y).toBe(55);
    expect(tree.width).toBe(440);
    expect(tree.height).toBe(110);
  });

  it('starts a tree of its own for each file nothing reaches, in reading order', () => {
    const tree = layoutTree(items('rules', 'readme', 'lonely', 'faq', 'answers'), [{ from: 'rules', to: 'readme' }, { from: 'faq', to: 'answers' }], ['rules'], options);
    const roots = tree.placed.filter((p) => p.depth === 0).map((p) => p.id);
    expect(roots).toEqual(['rules', 'lonely', 'faq']);
    expect(tree.placed.map((p) => [p.id, p.parent, p.y])).toEqual([
      ['rules', undefined, 35],
      ['readme', 'rules', 35],
      ['lonely', undefined, 75],
      ['faq', undefined, 115],
      ['answers', 'faq', 115],
    ]);
  });

  it('starts from the first file when there is no root, and handles nothing at all', () => {
    expect(layoutTree(items('readme', 'guide'), [{ from: 'readme', to: 'guide' }], [], options).placed.map((p) => [p.id, p.depth])).toEqual([
      ['readme', 0],
      ['guide', 1],
    ]);
    expect(layoutTree([], [], [], options)).toEqual({ placed: [], width: 20, height: 0 });
  });

  it('is the same every time', () => {
    const links = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a' },
    ];
    expect(layoutTree(items('a', 'b', 'c'), links, ['a'], options)).toEqual(layoutTree(items('a', 'b', 'c'), links, ['a'], options));
  });
});

describe('curve', () => {
  it('runs from the right edge of one label to the left edge of a label further right', () => {
    expect(curve({ x: 0, y: 10, width: 100 }, { x: 200, y: 50, width: 80 })).toBe('M100 10 C150 10, 150 50, 200 50');
  });

  it('loops out to the right for a link back or within a column', () => {
    expect(curve({ x: 200, y: 10, width: 100 }, { x: 200, y: 90, width: 60 })).toBe('M300 10 C336 10, 336 90, 260 90');
  });
});
