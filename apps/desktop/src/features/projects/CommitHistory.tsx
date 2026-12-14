// A repository's latest commits as a history graph: the line the newest commit is on in
// blue, each branch merged into it in a colour of its own.
//
// Pointing at a commit's part of the graph (or focusing its row from the keyboard) opens a
// card with the author, the message and the changed lines. The card settles in, slides up
// or down to the next commit as the pointer moves, and settles out when it leaves the
// graph. While it is open, the branches that commit is on or meets stay at full strength
// and the others fade to half.
//
// When the history first appears the graph draws itself from the oldest commit up to the
// newest, one row after another (styles under "Commit history" in app.css).

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useLoad } from '../../app/client';
import type { Id, RepositoryCommit, RepositoryDiffLine } from '../../domain/types';
import { formatDateTime, plural, timeAgo } from '../../ui/format';
import { layoutGraph, type GraphRow } from '../../ui/commitGraph';

/** The geometry of one row, in SVG units. The row is drawn --commit-row-height tall and each lane --commit-lane-width wide (tokens.css), the same proportions. */
const ROW = 40;
const LANE = 18;
const MID = ROW / 2;
const CORNER = 6;
const GRAPH_COLORS = 6;
/** Rows shown before "Show earlier commits". */
const FIRST_SHOWN = 12;
const PREVIEW_LINES = 6;
const DIFF_PREFIX: Record<RepositoryDiffLine['kind'], string> = { added: '+', removed: '−', context: ' ' };
/**
 * How long the card waits after the pointer leaves a commit's graph before it closes. A
 * pointer moving down the narrow graph column often strays off it for a moment; the wait
 * lets the card slide on to the next commit instead of closing and opening again.
 */
const CLOSE_DELAY_MILLIS = 300;
/** Between the graph and the card, and between the card and the window's edge, in pixels. */
const CARD_GAP = 12;
const EDGE_MARGIN = 8;
/** How long after the last scroll the card goes back to sliding between commits. */
const SCROLL_SETTLE_MILLIS = 120;

const x = (lane: number) => LANE / 2 + lane * LANE;

/** CSS colour for a branch: the main line is --graph-0, branches go round the rest. */
export function graphColor(color: number): string {
  return `var(--graph-${color === 0 ? 0 : 1 + ((color - 1) % (GRAPH_COLORS - 1))})`;
}

/** The branches a commit is on or meets: its own, any that end at it and any it merges in. */
export function branchesOf(row: GraphRow): Set<number> {
  return new Set([row.color, ...row.joins.map((l) => l.color), ...row.forks.map((l) => l.color)]);
}

/** A line down from (x1, y1) to (x2, y2) that turns across at height `across` with rounded corners. */
function elbow(x1: number, y1: number, x2: number, y2: number, across: number): string {
  const d = Math.sign(x2 - x1);
  return [`M ${x1} ${y1}`, `L ${x1} ${across - CORNER}`, `Q ${x1} ${across} ${x1 + d * CORNER} ${across}`, `L ${x2 - d * CORNER} ${across}`, `Q ${x2} ${across} ${x2} ${across + CORNER}`, `L ${x2} ${y2}`].join(' ');
}

/**
 * Every line is drawn top to bottom and reveals from its bottom end, so the graph grows
 * upwards. `part` says when in the row's turn it draws: the lower half, the upper half, or
 * the whole row for a line passing by.
 */
function Line({ d, color, part, dim }: { d: string; color: number; part: 'low' | 'high' | 'through'; dim: boolean }) {
  return <path d={d} stroke={graphColor(color)} pathLength={1} className={`commit-line commit-line-${part}${dim ? ' commit-dim' : ''}`} data-branch={color} />;
}

function GraphCell({ row, width, head, highlight }: { row: GraphRow; width: number; head: boolean; highlight: Set<number> | null }) {
  const cx = x(row.lane);
  const color = graphColor(row.color);
  const dim = (branch: number) => highlight !== null && !highlight.has(branch);
  return (
    <svg className="commit-graph" viewBox={`0 0 ${width * LANE} ${ROW}`} aria-hidden="true">
      {row.through.map((l) => (
        <Line key={`t${l.lane}`} d={`M ${x(l.lane)} 0 V ${ROW}`} color={l.color} part="through" dim={dim(l.color)} />
      ))}
      {row.forks.map((l) => (
        <Line key={`f${l.lane}`} d={elbow(cx, MID, x(l.lane), ROW, MID + MID / 2)} color={l.color} part="low" dim={dim(l.color)} />
      ))}
      {row.down ? <Line d={`M ${cx} ${MID} V ${ROW}`} color={row.color} part="low" dim={dim(row.color)} /> : null}
      {row.joins.map((l) => (
        <Line key={`j${l.lane}`} d={elbow(x(l.lane), 0, cx, MID, MID / 2)} color={l.color} part="high" dim={dim(l.color)} />
      ))}
      {row.up ? <Line d={`M ${cx} 0 V ${MID}`} color={row.color} part="high" dim={dim(row.color)} /> : null}
      <g className={dim(row.color) ? 'commit-dot commit-dim' : 'commit-dot'} data-branch={row.color}>
        <circle cx={cx} cy={MID} r={8} fill={color} className="commit-halo" />
        {head ? <circle cx={cx} cy={MID} r={6} stroke={color} className="commit-head" /> : <circle cx={cx} cy={MID} r={4.5} fill={color} />}
      </g>
    </svg>
  );
}

function initials(name: string): string {
  const words = name.split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '')).toUpperCase();
}

function changedText(commit: RepositoryCommit): string {
  return commit.filesChanged === 0 ? 'No files changed' : `${plural(commit.filesChanged, 'file')} changed`;
}

function CommitDiffPreview({ repositoryId, hash }: { repositoryId: Id; hash: string }) {
  const diff = useLoad(['repositoryDiff', repositoryId, { source: 'commit', commit: hash }],
    (client) => client.repositoryDiff(repositoryId, { source: 'commit', commit: hash }));
  const result = diff.data;
  if (!result) return <p className="commit-diff-preview faint">{diff.error ? 'Could not read this diff.' : 'Reading diff…'}</p>;
  if (result.state !== 'ok') return <p className="commit-diff-preview faint">{result.message ?? 'Diff unavailable.'}</p>;

  const file = result.files.find((entry) => entry.hunks.some((hunk) => hunk.lines.length > 0));
  const lines = file?.hunks.flatMap((hunk) => hunk.lines.filter((line) => line.kind !== 'context')) ?? [];
  const remainingFiles = result.files.length + result.omittedFiles - (file ? 1 : 0);
  return (
    <div className="commit-diff-preview">
      {file ? (
        <>
          <p className="commit-diff-path mono" title={file.path}>{file.path}</p>
          <pre className="commit-diff-lines"><code>
            {lines.slice(0, PREVIEW_LINES).map((line, index) => (
              <span key={index} className={line.kind === 'added' ? 'commit-added' : 'commit-removed'}>
                {DIFF_PREFIX[line.kind]} {line.text}
              </span>
            ))}
          </code></pre>
          {lines.length > PREVIEW_LINES || file.truncated ? <p className="faint">More changes in this file.</p> : null}
        </>
      ) : remainingFiles === 0 ? <p className="faint">No files changed.</p> : <p className="faint">No text changes to preview.</p>}
      {remainingFiles > 0 ? <p className="faint">{plural(remainingFiles, file ? 'more file changed' : 'file changed', file ? 'more files changed' : 'files changed')}</p> : null}
    </div>
  );
}

function CommitCard({ commit, row, leaving, cardRef, onLeft, diffRepositoryId, tooltipId }: {
  commit: RepositoryCommit;
  row: number;
  leaving: boolean;
  cardRef: RefObject<HTMLDivElement | null>;
  onLeft: () => void;
  diffRepositoryId?: Id;
  tooltipId: string;
}) {
  const className = ['commit-card', leaving ? 'commit-card-leaving' : ''].filter(Boolean).join(' ');
  return (
    <div
      ref={cardRef}
      className={className}
      style={{ '--commit-row': row } as CSSProperties}
      id={diffRepositoryId ? tooltipId : undefined}
      role={diffRepositoryId ? 'tooltip' : undefined}
      aria-hidden={diffRepositoryId ? undefined : true}
      // Closing is a transition, not an animation, so reopening part-way through turns it
      // round from where it is instead of starting the entrance again from nothing.
      onTransitionEnd={(event) => {
        if (leaving && event.target === event.currentTarget && event.propertyName === 'opacity') onLeft();
      }}
    >
      <div className="commit-card-head">
        <span className="commit-avatar">{initials(commit.author)}</span>
        <span className="commit-card-author">{commit.author}</span>
        <span className="faint" title={formatDateTime(commit.committedAt)}>
          {timeAgo(commit.committedAt)}
        </span>
      </div>
      {/* The row already shows the subject, so the card shows the longer message when there is one. */}
      <div className="commit-card-message">{commit.body || commit.subject}</div>
      <div className="commit-card-foot">
        <span>{changedText(commit)}</span>
        {commit.insertions > 0 ? <span className="commit-added">+{commit.insertions}</span> : null}
        {commit.deletions > 0 ? <span className="commit-removed">−{commit.deletions}</span> : null}
        <span className="spacer" />
        <span className="mono faint">{commit.shortHash}</span>
      </div>
      {diffRepositoryId ? <CommitDiffPreview repositoryId={diffRepositoryId} hash={commit.hash} /> : null}
    </div>
  );
}

export function CommitHistory({ commits, label, diffRepositoryId }: { commits: RepositoryCommit[]; label: string; diffRepositoryId?: Id }) {
  const tooltipId = useId();
  const graph = useMemo(() => layoutGraph(commits), [commits]);
  const [shown, setShown] = useState(FIRST_SHOWN);
  /** The commit whose card is open, or null. */
  const [active, setActive] = useState<number | null>(null);
  /** The commit the card shows: the open one, or the last one while the card settles out. */
  const [carded, setCarded] = useState<number | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const rowsRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLLIElement | null)[]>([]);
  const visible = commits.slice(0, shown);

  useEffect(() => () => clearTimeout(closing.current), []);

  // The card lives outside this component's box (see the portal below), so it is placed
  // from where the commit's row is on screen: beside the graph, under the row, or above it
  // when there is more room there, and always kept inside the window.
  const place = useCallback(() => {
    const card = cardRef.current;
    const row = carded === null ? null : rowRefs.current[carded];
    if (!card || !row) return;
    const rowBox = row.getBoundingClientRect();
    const graphBox = row.querySelector('.commit-graph-hit')?.getBoundingClientRect() ?? rowBox;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const below = window.innerHeight - rowBox.bottom - EDGE_MARGIN;
    const above = rowBox.top - EDGE_MARGIN;
    const up = height > below && above > below;
    const top = Math.max(EDGE_MARGIN, Math.min(up ? rowBox.top - height : rowBox.bottom, window.innerHeight - height - EDGE_MARGIN));
    const left = Math.max(EDGE_MARGIN, Math.min(graphBox.right + CARD_GAP, window.innerWidth - width - EDGE_MARGIN));
    card.dataset.side = up ? 'above' : 'below';
    card.style.top = `${top}px`;
    card.style.left = `${left}px`;
  }, [carded]);

  // Before paint, so the card never shows at its unplaced position.
  useLayoutEffect(() => {
    place();
    const card = cardRef.current;
    if (!card || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(place);
    observer.observe(card);
    return () => observer.disconnect();
  }, [place, shown]);

  // Scrolling the list (or anything around it) moves the row under the card, so the card
  // follows at once rather than sliding after it.
  useEffect(() => {
    if (carded === null) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const follow = () => {
      const card = cardRef.current;
      if (card) card.style.transition = 'none';
      place();
      clearTimeout(settle);
      settle = setTimeout(() => cardRef.current?.style.removeProperty('transition'), SCROLL_SETTLE_MILLIS);
    };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      clearTimeout(settle);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [carded, place]);

  // Under reduce motion the fade takes no time, and a transition that takes no time never
  // ends with an event, so the card is removed at once.
  const leaving = active === null && carded !== null;
  useEffect(() => {
    if (leaving && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) setCarded(null);
  }, [leaving]);

  const open = (index: number) => {
    clearTimeout(closing.current);
    setActive(index);
    setCarded(index);
  };
  const close = (now = false) => {
    clearTimeout(closing.current);
    if (now) setActive(null);
    else closing.current = setTimeout(() => setActive(null), CLOSE_DELAY_MILLIS);
  };

  const highlight = active === null ? null : branchesOf(graph.rows[active]!);
  const cardCommit = carded === null ? undefined : visible[carded];

  return (
    <div className="commit-history" style={{ '--commit-lanes': graph.width } as CSSProperties}>
      {/* The card and the drawing are this component's own motion; layout motion stays out. */}
      <div className="commit-history-rows" data-layout="none" ref={rowsRef}>
        <ol className="commit-rows" aria-label={label}>
          {visible.map((commit, i) => {
            const row = graph.rows[i]!;
            const classes = ['commit-row', row.mainline ? '' : 'commit-row-side', active === i ? 'commit-row-active' : ''].filter(Boolean).join(' ');
            return (
              <li
                key={commit.hash}
                ref={(element) => {
                  rowRefs.current[i] = element;
                }}
                className={classes}
                // The oldest row shown draws first, the newest last.
                style={{ '--draw-step': visible.length - 1 - i } as CSSProperties}
                tabIndex={0}
                aria-describedby={active === i && diffRepositoryId ? tooltipId : undefined}
                onFocus={() => open(i)}
                onBlur={() => close()}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') close(true);
                }}
              >
                <span className="commit-graph-hit" onMouseEnter={() => open(i)} onMouseLeave={() => close()}>
                  <GraphCell row={row} width={graph.width} head={i === 0} highlight={highlight} />
                </span>
                <span className="commit-subject">{commit.subject}</span>
                <span className="visually-hidden">
                  {`, ${commit.author}, ${timeAgo(commit.committedAt)}, ${changedText(commit)}, ${commit.insertions} lines added, ${commit.deletions} removed`}
                </span>
              </li>
            );
          })}
        </ol>
        {/*
          The card is drawn on the page itself, not inside the list, so a scrolling or
          clipping parent can neither cut it off nor grow scroll bars to reach it. Inside a
          modal dialog it stays in the dialog, or it would sit under it.
        */}
        {cardCommit && carded !== null
          ? createPortal(<CommitCard commit={cardCommit} row={carded} leaving={leaving} cardRef={cardRef} onLeft={() => setCarded(null)} diffRepositoryId={diffRepositoryId} tooltipId={tooltipId} />, rowsRef.current?.closest('dialog') ?? document.body)
          : null}
      </div>
      {commits.length > shown ? (
        <button className="button button-quiet button-small commit-more" type="button" onClick={() => setShown(commits.length)}>
          Show {plural(commits.length - shown, 'earlier commit')}
        </button>
      ) : null}
    </div>
  );
}
