// Lays out linked files as a tree that reads left to right, in the manner of the folder
// picker in inVectus: the files an agent starts from (the instruction files) sit in the
// first column, the files they link to branch out to the right of them, the files those
// link to further right, and so on. A file sits at the middle of the files it leads to;
// files that lead nowhere get evenly spaced rows. Each column is as wide as its widest label.
//
// Links form a web, not a tree, so each file hangs from the first file that reaches it, going
// column by column (breadth first) and in reading order. The tree draws only those lines; the
// component draws a chosen file's other links over it, with `curve`.
//
// Pure: no DOM. The component says how wide each label is.

export interface TreeItem {
  id: string;
  /** The label's width in pixels. */
  width: number;
}

export interface TreeLink {
  from: string;
  to: string;
}

export interface Placed {
  id: string;
  /** The file it hangs from; none for a file in the first column. */
  parent?: string;
  depth: number;
  /** The label's left edge and vertical centre. */
  x: number;
  y: number;
  width: number;
}

export interface Tree {
  placed: Placed[];
  width: number;
  height: number;
}

export interface TreeOptions {
  /** Distance between one row's centre and the next. */
  row?: number;
  /** Space around the whole tree. */
  pad?: number;
  /** Space between one column's widest label and the next column. */
  gap?: number;
  /** The label's height. */
  height?: number;
}

/** Each item's links out, to known items other than itself, in the items' order, without repeats. */
export function linksOut(items: TreeItem[], links: TreeLink[]): Map<string, string[]> {
  const order = new Map(items.map((item, i) => [item.id, i]));
  const out = new Map<string, string[]>(items.map((item) => [item.id, []]));
  for (const { from, to } of links) {
    if (from === to || !order.has(from) || !order.has(to)) continue;
    const list = out.get(from)!;
    if (!list.includes(to)) list.push(to);
  }
  for (const list of out.values()) list.sort((a, b) => order.get(a)! - order.get(b)!);
  return out;
}

/**
 * `items` in reading order; `roots` start the first column. A file no root reaches starts a
 * tree of its own, in reading order, after the roots' trees.
 */
export function layoutTree(items: TreeItem[], links: TreeLink[], roots: string[], options: TreeOptions = {}): Tree {
  const row = options.row ?? 40;
  const pad = options.pad ?? 28;
  const gap = options.gap ?? 64;
  const height = options.height ?? 30;
  const out = linksOut(items, links);
  const byId = new Map(items.map((item) => [item.id, item]));

  const parent = new Map<string, string | undefined>();
  const depth = new Map<string, number>();
  const children = new Map<string, string[]>(items.map((item) => [item.id, []]));
  const starts: string[] = [];
  const grow = (start: string) => {
    if (parent.has(start)) return;
    starts.push(start);
    parent.set(start, undefined);
    depth.set(start, 0);
    const queue = [start];
    while (queue.length) {
      const id = queue.shift()!;
      for (const next of out.get(id) ?? []) {
        if (parent.has(next)) continue;
        parent.set(next, id);
        depth.set(next, depth.get(id)! + 1);
        children.get(id)!.push(next);
        queue.push(next);
      }
    }
  };
  for (const root of roots) if (byId.has(root)) grow(root);
  for (const item of items) grow(item.id);

  const ys = new Map<string, number>();
  let rows = 0;
  const place = (id: string) => {
    const kids = children.get(id)!;
    kids.forEach(place);
    if (kids.length === 0) ys.set(id, pad + rows++ * row + height / 2);
    else ys.set(id, (ys.get(kids[0]!)! + ys.get(kids[kids.length - 1]!)!) / 2);
  };
  starts.forEach(place);

  const widest: number[] = [];
  for (const item of items) widest[depth.get(item.id)!] = Math.max(widest[depth.get(item.id)!] ?? 0, item.width);
  const xs: number[] = [];
  widest.forEach((_, d) => xs.push(d === 0 ? pad : xs[d - 1]! + (widest[d - 1] ?? 0) + gap));

  // In the order the tree is read: each file followed by what hangs from it.
  const placed: Placed[] = [];
  const visit = (id: string) => {
    const p = parent.get(id);
    placed.push({ id, ...(p === undefined ? {} : { parent: p }), depth: depth.get(id)!, x: xs[depth.get(id)!]!, y: ys.get(id)!, width: byId.get(id)!.width });
    children.get(id)!.forEach(visit);
  };
  starts.forEach(visit);

  return {
    placed,
    width: Math.max(0, ...placed.map((p) => p.x + p.width)) + pad,
    height: rows === 0 ? 0 : pad * 2 + (rows - 1) * row + height,
  };
}

/**
 * A curved line from label `a` to label `b`, as an SVG path. Left to right it leaves `a`'s
 * right edge and enters `b`'s left edge, like the lines of a tree; a link back to an earlier
 * column, or within one, loops out to the right of both.
 */
export function curve(a: { x: number; y: number; width: number }, b: { x: number; y: number; width: number }): string {
  const right = a.x + a.width;
  if (b.x >= right) {
    const mid = (right + b.x) / 2;
    return `M${right} ${a.y} C${mid} ${a.y}, ${mid} ${b.y}, ${b.x} ${b.y}`;
  }
  const end = b.x + b.width;
  const bulge = Math.max(right, end) + 36;
  return `M${right} ${a.y} C${bulge} ${a.y}, ${bulge} ${b.y}, ${end} ${b.y}`;
}
