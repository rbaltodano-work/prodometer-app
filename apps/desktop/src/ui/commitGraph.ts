// Lays out a commit history as a graph: one lane per line of development, newest first.
//
// Commits arrive in topological order (children before parents), as `git log --topo-order`
// gives them. Each lane waits for the commit it leads to. A commit takes the leftmost lane
// waiting for it; other lanes waiting for it end there (a branch joining back where it
// started). Its first parent continues in its own lane; each further parent (a merge)
// opens a lane of its own, or joins the lane already waiting for that parent.
//
// Pure: no DOM, no sizes. The component draws each row from what is here.

export interface GraphCommit {
  hash: string;
  parents: string[];
}

export interface Lane {
  lane: number;
  /** 0 for the line the newest commit is on; 1, 2, 3… for each branch line after it. */
  color: number;
}

export interface GraphRow extends Lane {
  /** A line comes into the dot from above, in its own lane. */
  up: boolean;
  /** Its first parent continues below, in its own lane. */
  down: boolean;
  /** Lanes passing this row without touching the commit. */
  through: Lane[];
  /** Lanes from above that end at this commit; drawn curving into it in the upper half. */
  joins: Lane[];
  /** Lanes to this commit's other parents; drawn curving out of it in the lower half. */
  forks: Lane[];
  /** On the first-parent line from the newest commit: the history as the branch itself saw it. */
  mainline: boolean;
}

export interface Graph {
  rows: GraphRow[];
  /** How many lanes wide the graph is at its widest. */
  width: number;
}

export function layoutGraph(commits: readonly GraphCommit[]): Graph {
  const mainline = new Set<string>();
  const index = new Map(commits.map((c, i) => [c.hash, i]));
  for (let at = commits.length > 0 ? 0 : undefined; at !== undefined; ) {
    const commit = commits[at]!;
    mainline.add(commit.hash);
    const first = commit.parents[0];
    at = first === undefined ? undefined : index.get(first);
  }

  /** The commit each lane is waiting for, or null for a free lane. */
  const lanes: (string | null)[] = [];
  const colors: number[] = [];
  let nextColor = 1;
  let width = 0;
  const freeLane = (except: number) => {
    const free = lanes.findIndex((hash, i) => hash === null && i !== except);
    return free === -1 ? lanes.length : free;
  };

  const rows = commits.map((commit, row): GraphRow => {
    const waiting = lanes.flatMap((hash, i) => (hash === commit.hash ? [i] : []));
    const up = waiting.length > 0;
    let lane: number;
    if (up) {
      lane = waiting[0]!;
    } else {
      lane = freeLane(-1);
      colors[lane] = row === 0 ? 0 : nextColor++;
    }
    lanes[lane] = commit.hash;

    const joins = waiting.slice(1).map((i) => ({ lane: i, color: colors[i]! }));
    for (const join of joins) lanes[join.lane] = null;
    const through = lanes.flatMap((hash, i) => (hash !== null && i !== lane ? [{ lane: i, color: colors[i]! }] : []));

    const [first, ...others] = commit.parents;
    lanes[lane] = first ?? null;
    const forks: Lane[] = [];
    for (const parent of others) {
      const existing = lanes.indexOf(parent);
      if (existing !== -1 && existing !== lane) {
        forks.push({ lane: existing, color: colors[existing]! });
        continue;
      }
      const opened = freeLane(lane);
      lanes[opened] = parent;
      colors[opened] = nextColor++;
      forks.push({ lane: opened, color: colors[opened]! });
    }

    width = Math.max(width, lanes.length, lane + 1);
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();
    return { lane, color: colors[lane]!, up, down: first !== undefined, through, joins, forks, mainline: mainline.has(commit.hash) };
  });

  return { rows, width };
}
