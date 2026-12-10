// Lays out linked files in columns that read left to right: the files an agent starts from
// (the instruction files) in the first column, and every other file to the right of the files
// that link to it where there is room, so most links run forwards. A column holds only a
// handful of files and there are only a few columns, so the drawing stays compact even when
// every file links to every other.
//
// Lines never pass behind a label. A curve only runs in the open gap between two columns. A
// link that skips columns gets a lane of its own through each column it crosses, between the
// labels, and the labels in a column are ordered to keep crossings few. Links form a web, so
// some run backwards: those go right to left on lanes of their own. Two files in the same
// column are joined by a bracket in the gap beside it, not a loop round the other files.
//
// The usual layered drawing of a graph (after Sugiyama): break the cycles, assign columns,
// add a lane wherever a link crosses a column, order each column by the average place of its
// neighbours, then route. Pure: no DOM. The component says how wide each label is.

export interface LayoutItem {
  id: string;
  /** The label's width in pixels. */
  width: number;
}

export interface LayoutLink {
  from: string;
  to: string;
}

export interface PlacedLabel {
  id: string;
  /** Its column, counted from 0. */
  layer: number;
  /** The label's left edge and vertical centre. */
  x: number;
  y: number;
  width: number;
}

/** Forward: to a later column. Back: to an earlier one. Within: to a file in the same column. */
export type Runs = 'forward' | 'back' | 'within';

export interface RoutedLink {
  /** The file that links. */
  from: string;
  /** The file it links to. */
  to: string;
  /** An SVG path from `from` to `to`, so anything that flows along it shows the direction. */
  d: string;
  runs: Runs;
}

export interface LinkLayout {
  labels: PlacedLabel[];
  links: RoutedLink[];
  width: number;
  height: number;
}

export interface LayoutOptions {
  /** The label's height. */
  labelHeight?: number;
  /** Space between one label and the next in a column. */
  gap?: number;
  /** Room given to a line passing through a column. */
  lane?: number;
  /** Space between one column (with its brackets) and the next. */
  columnGap?: number;
  /** Space around the whole drawing. */
  pad?: number;
  /** Most files in one column. By default it grows slowly with the number of files. */
  perColumn?: number;
}

/** Each item's links out, to known items other than itself, in the items' order, without repeats. */
export function linksOut(items: LayoutItem[], links: LayoutLink[]): Map<string, string[]> {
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

/** The most files in one column when the caller does not say. */
export const perColumnFor = (count: number) => Math.max(4, Math.ceil(Math.sqrt(count) * 1.3));
/** The most columns: one more than the files need, and never fewer than four. */
export const columnsFor = (count: number, perColumn: number) => Math.max(4, Math.ceil(count / perColumn) + 1);

/** Room between brackets side by side, and between a column and its first bracket. */
const TRACK = 6;
const BRACKET_INSET = 10;

interface Slot {
  key: string;
  layer: number;
  /** A file's label, or a lane for a line passing through. */
  real: boolean;
}

interface Edge {
  link: LayoutLink;
  runs: Runs;
  /** The slots it passes through, from its end in the earlier column to the later one. */
  chain: string[];
}

const pairKey = (a: string, b: string) => `${a}\u0000${b}`;
const round = (value: number) => Math.round(value * 10) / 10;

/**
 * `items` in reading order; `roots` (the instruction files) start the first column, and a
 * link into one of them from another file counts as a link back. Files that nothing links to
 * start in the first column too, room allowing.
 */
export function layoutLinks(items: LayoutItem[], links: LayoutLink[], roots: string[], options: LayoutOptions = {}): LinkLayout {
  const labelHeight = options.labelHeight ?? 30;
  const gap = options.gap ?? 18;
  const lane = options.lane ?? 10;
  const columnGap = options.columnGap ?? 112;
  const pad = options.pad ?? 28;
  const cap = Math.max(1, options.perColumn ?? perColumnFor(items.length));
  const most = columnsFor(items.length, cap);
  if (items.length === 0) return { labels: [], links: [], width: 0, height: 0 };

  const out = linksOut(items, links);
  const index = new Map(items.map((item, i) => [item.id, i]));
  const widthOf = new Map(items.map((item) => [item.id, item.width]));
  const rootList = roots.filter((id, i) => index.has(id) && roots.indexOf(id) === i);
  const rootSet = new Set(rootList);
  const priority = (id: string) => (rootSet.has(id) ? rootList.indexOf(id) : rootList.length + index.get(id)!);
  const byPriority = items.map((item) => item.id).sort((a, b) => priority(a) - priority(b));
  const all = items.flatMap((item) => out.get(item.id)!.map((to) => ({ from: item.id, to })));

  // 1. Break the cycles. A link into an instruction file from another file runs back; of the
  // rest, a link to a file still being walked (depth first, in priority order) closes a loop.
  const back = new Set<string>();
  for (const link of all) if (rootSet.has(link.to) && !rootSet.has(link.from)) back.add(pairKey(link.from, link.to));
  const walked = new Map<string, 'walking' | 'done'>();
  const walk = (id: string) => {
    walked.set(id, 'walking');
    for (const to of out.get(id)!) {
      if (back.has(pairKey(id, to))) continue;
      const state = walked.get(to);
      if (state === 'walking') back.add(pairKey(id, to));
      else if (state === undefined) walk(to);
    }
    walked.set(id, 'done');
  };
  for (const id of byPriority) if (!walked.has(id)) walk(id);

  // 2. Columns. In priority order, once every file leading to it is placed: one column right of
  // the right-most of them, or further right while a column is full. Past the last column a
  // file stays in it, or in the nearest column before it with room.
  const before = new Map<string, string[]>(items.map((item) => [item.id, []]));
  const after = new Map<string, string[]>(items.map((item) => [item.id, []]));
  const waiting = new Map<string, number>(items.map((item) => [item.id, 0]));
  for (const link of all) {
    const [early, late] = back.has(pairKey(link.from, link.to)) ? [link.to, link.from] : [link.from, link.to];
    before.get(late)!.push(early);
    after.get(early)!.push(late);
    waiting.set(late, waiting.get(late)! + 1);
  }
  const layer = new Map<string, number>();
  const filled: number[] = Array.from({ length: most }, () => 0);
  const ready = byPriority.filter((id) => waiting.get(id) === 0);
  while (ready.length) {
    ready.sort((a, b) => priority(a) - priority(b));
    const id = ready.shift()!;
    const lowest = Math.min(most - 1, Math.max(0, ...before.get(id)!.map((early) => layer.get(early)! + 1)));
    let at = lowest;
    while (at < most && filled[at]! >= cap) at++;
    if (at === most) for (at = lowest; filled[at]! >= cap; ) at--;
    layer.set(id, at);
    filled[at]!++;
    for (const late of after.get(id)!) {
      waiting.set(late, waiting.get(late)! - 1);
      if (waiting.get(late) === 0) ready.push(late);
    }
  }
  const used = Math.max(...layer.values()) + 1;
  const columns: Slot[][] = Array.from({ length: used }, () => []);
  for (const id of [...layer.keys()]) columns[layer.get(id)!]!.push({ key: id, layer: layer.get(id)!, real: true });

  // 3. A lane wherever a link crosses a column.
  const slots = new Map<string, Slot>(columns.flat().map((slot) => [slot.key, slot]));
  let lanes = 0;
  const edges: Edge[] = all.map((link) => {
    const a = layer.get(link.from)!;
    const b = layer.get(link.to)!;
    if (a === b) return { link, runs: 'within', chain: [link.from, link.to] };
    const [early, late] = a < b ? [link.from, link.to] : [link.to, link.from];
    const chain = [early];
    for (let at = Math.min(a, b) + 1; at < Math.max(a, b); at++) {
      const slot: Slot = { key: `\u0001${lanes++}`, layer: at, real: false };
      slots.set(slot.key, slot);
      columns[at]!.push(slot);
      chain.push(slot.key);
    }
    chain.push(late);
    return { link, runs: a < b ? 'forward' : 'back', chain };
  });
  const across = edges.filter((edge) => edge.runs !== 'within');

  // 4. Order each column by the average place of its neighbours, sweeping right then left,
  // and keep the order with the fewest crossings.
  const up = new Map<string, string[]>([...slots.keys()].map((key) => [key, []]));
  const down = new Map<string, string[]>([...slots.keys()].map((key) => [key, []]));
  for (const { chain } of across)
    for (let i = 1; i < chain.length; i++) {
      up.get(chain[i]!)!.push(chain[i - 1]!);
      down.get(chain[i - 1]!)!.push(chain[i]!);
    }
  const place = new Map<string, number>();
  const number = () => columns.forEach((column) => column.forEach((slot, i) => place.set(slot.key, i)));
  const crossings = () => {
    let total = 0;
    for (let at = 0; at + 1 < columns.length; at++) {
      const pairs = columns[at]!.flatMap((slot) => down.get(slot.key)!.map((next) => [place.get(slot.key)!, place.get(next)!] as const));
      for (let i = 0; i < pairs.length; i++)
        for (let j = i + 1; j < pairs.length; j++) if ((pairs[i]![0] - pairs[j]![0]) * (pairs[i]![1] - pairs[j]![1]) < 0) total++;
    }
    return total;
  };
  const reorder = (at: number, neighbours: Map<string, string[]>) => {
    const centre = (slot: Slot) => {
      const near = neighbours.get(slot.key)!;
      return near.length ? near.reduce((sum, key) => sum + place.get(key)!, 0) / near.length : place.get(slot.key)!;
    };
    const keyed = columns[at]!.map((slot) => ({ slot, centre: centre(slot), was: place.get(slot.key)! }));
    keyed.sort((a, b) => a.centre - b.centre || a.was - b.was);
    columns[at] = keyed.map((entry) => entry.slot);
    columns[at]!.forEach((slot, i) => place.set(slot.key, i));
  };
  number();
  let best = { crossings: crossings(), columns: columns.map((column) => [...column]) };
  for (let sweep = 0; sweep < 8 && best.crossings > 0; sweep++) {
    if (sweep % 2 === 0) for (let at = 1; at < columns.length; at++) reorder(at, up);
    else for (let at = columns.length - 2; at >= 0; at--) reorder(at, down);
    const now = crossings();
    if (now < best.crossings) best = { crossings: now, columns: columns.map((column) => [...column]) };
  }
  best.columns.forEach((column, at) => (columns[at] = column));
  number();

  // 5. Heights. Each column is centred on the tallest; a label takes a row and a gap, a lane
  // only a little room.
  const room = (slot: Slot) => (slot.real ? labelHeight + gap : lane);
  const tall = columns.map((column) => column.reduce((sum, slot) => sum + room(slot), 0));
  const tallest = Math.max(...tall);
  const centreY = new Map<string, number>();
  columns.forEach((column, at) => {
    let y = pad - gap / 2 + (tallest - tall[at]!) / 2;
    for (const slot of column) {
      centreY.set(slot.key, y + room(slot) / 2);
      y += room(slot);
    }
  });

  // 6. Brackets, in the gap to the right of their column: the shortest nearest the column, and
  // brackets that would overlap side by side.
  const track = new Map<Edge, number>();
  const tracks = columns.map(() => 0);
  columns.forEach((_, at) => {
    const taken: Array<Array<[number, number]>> = [];
    const span = (edge: Edge) => [centreY.get(edge.link.from)!, centreY.get(edge.link.to)!].sort((a, b) => a - b) as [number, number];
    const here = edges.filter((edge) => edge.runs === 'within' && layer.get(edge.link.from) === at);
    here.sort((a, b) => span(a)[1] - span(a)[0] - (span(b)[1] - span(b)[0]) || span(a)[0] - span(b)[0]);
    for (const edge of here) {
      const [top, bottom] = span(edge);
      let k = 0;
      while (taken[k]?.some(([t, b]) => top <= b && bottom >= t)) k++;
      (taken[k] ??= []).push([top, bottom]);
      track.set(edge, k);
      tracks[at] = Math.max(tracks[at]!, k + 1);
    }
  });

  // 7. Widths. Each column is as wide as its widest label, then its brackets, then the gap.
  const widest = columns.map((column) => Math.max(0, ...column.filter((slot) => slot.real).map((slot) => widthOf.get(slot.key)!)));
  const brackets = tracks.map((count) => (count ? BRACKET_INSET * 2 + (count - 1) * TRACK : 0));
  const left: number[] = [];
  widest.forEach((_, at) => left.push(at === 0 ? pad : left[at - 1]! + widest[at - 1]! + brackets[at - 1]! + columnGap));
  /** Where lines leave a column: past its widest label and its brackets. */
  const exit = (at: number) => left[at]! + widest[at]! + brackets[at]!;

  const labels: PlacedLabel[] = items.map((item) => ({ id: item.id, layer: layer.get(item.id)!, x: left[layer.get(item.id)!]!, y: centreY.get(item.id)!, width: item.width }));

  // 8. Routes. Across columns: along a label's row to where lines leave its column, across
  // the gap on a curve, straight through a lane, and so on to the far end's label. A pair of
  // files that link both ways would share a line, so the two lines sit a little apart.
  const shared = new Map<string, number>();
  for (const edge of across) {
    const pair = pairKey(edge.chain[0]!, edge.chain[edge.chain.length - 1]!);
    shared.set(pair, (shared.get(pair) ?? 0) + 1);
  }
  const routed: RoutedLink[] = edges.map((edge) => {
    const { link, runs, chain } = edge;
    if (runs === 'within') return { from: link.from, to: link.to, d: bracket(edge), runs };
    const nudge = (shared.get(pairKey(chain[0]!, chain[chain.length - 1]!)) ?? 0) > 1 ? (runs === 'back' ? -3 : 3) : 0;
    const points: Array<{ x: number; y: number }> = [];
    const kinds: Array<'line' | 'curve'> = [];
    chain.forEach((key, i) => {
      const at = slots.get(key)!.layer;
      const y = centreY.get(key)! + nudge;
      if (i === 0) {
        // Out of the label's right edge, along its row to where lines leave the column.
        points.push({ x: left[at]! + widthOf.get(key)!, y }, { x: exit(at), y });
        kinds.push('line');
        return;
      }
      kinds.push('curve');
      points.push({ x: left[at]!, y });
      if (i < chain.length - 1) {
        // A lane: straight through the column.
        kinds.push('line');
        points.push({ x: exit(at), y });
      }
    });
    if (runs === 'back') {
      points.reverse();
      kinds.reverse();
    }
    let d = `M${round(points[0]!.x)} ${round(points[0]!.y)}`;
    kinds.forEach((kind, i) => {
      const a = points[i]!;
      const b = points[i + 1]!;
      if (kind === 'line') {
        if (a.x !== b.x || a.y !== b.y) d += ` L${round(b.x)} ${round(b.y)}`;
      } else {
        const mid = round((a.x + b.x) / 2);
        d += ` C${mid} ${round(a.y)}, ${mid} ${round(b.y)}, ${round(b.x)} ${round(b.y)}`;
      }
    });
    return { from: link.from, to: link.to, d, runs };
  });

  /** Out of one label's right edge, along a track beside the column, into the other's right edge. */
  function bracket(edge: Edge): string {
    const at = layer.get(edge.link.from)!;
    const x = left[at]! + widest[at]! + BRACKET_INSET + track.get(edge)! * TRACK;
    const from = { x: left[at]! + widthOf.get(edge.link.from)!, y: centreY.get(edge.link.from)! };
    const to = { x: left[at]! + widthOf.get(edge.link.to)!, y: centreY.get(edge.link.to)! };
    const turn = Math.sign(to.y - from.y) * Math.min(5, Math.abs(to.y - from.y) / 2);
    return [
      `M${round(from.x)} ${round(from.y)}`,
      `L${round(x - Math.abs(turn))} ${round(from.y)}`,
      `Q${round(x)} ${round(from.y)}, ${round(x)} ${round(from.y + turn)}`,
      `L${round(x)} ${round(to.y - turn)}`,
      `Q${round(x)} ${round(to.y)}, ${round(x - Math.abs(turn))} ${round(to.y)}`,
      `L${round(to.x)} ${round(to.y)}`,
    ].join(' ');
  }

  return {
    labels,
    links: routed,
    width: exit(used - 1) + pad,
    height: pad * 2 + tallest - gap,
  };
}
