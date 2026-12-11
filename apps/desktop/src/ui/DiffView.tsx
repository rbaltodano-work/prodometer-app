// Draws the files of a Git diff, one column of lines or old and new side by side, with the
// search's matches marked. For a task's review it also shows which files the person has
// looked at, the agent's notes, and comments on lines; line numbers become buttons that
// pick the lines a new comment is about (Shift extends the pick).
//
// Presentational only: it is given the files and calls back; it reads nothing itself.

import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { DiffLayout } from '../app/diffPreferences';
import type { RepositoryDiffFile, RepositoryDiffLine } from '../domain/types';
import { highlight, hasMatch, isLine, lineTarget, linesLabel, splitRows, type LineSide } from './diffRows';
import { plural, timeAgo } from './format';
import { Segmented } from './Segmented';

const CHANGE_LABEL: Record<RepositoryDiffFile['change'], string> = { added: 'Added', removed: 'Deleted', modified: 'Changed', renamed: 'Renamed' };

/** What a review adds to a file. */
export interface DiffFileReview {
  viewed?: boolean;
  focusNote?: string | null;
  outsideScope?: boolean;
}

export interface LineSelection {
  path: string;
  side: LineSide;
  start: number;
  end: number;
}

export interface InlineComment {
  id: string;
  side: LineSide;
  lineStart: number;
  lineEnd: number;
  body: string;
  author: string;
  createdAt: number;
}

export interface DiffFilesProps {
  files: Array<RepositoryDiffFile & DiffFileReview>;
  layout: DiffLayout;
  query?: string;
  /** Marks a file as looked at, or not. Shows the checkbox. */
  onViewed?: (file: RepositoryDiffFile, viewed: boolean) => void;
  /** Comments already left on a file's lines. */
  commentsFor?: (path: string) => InlineComment[];
  /** Leaves a comment on picked lines. Makes line numbers pickable. Resolves to true when saved. */
  onComment?: (selection: LineSelection, body: string) => Promise<boolean>;
}

export function DiffFiles({ files, layout, query = '', onViewed, commentsFor, onComment }: DiffFilesProps) {
  const [selection, setSelection] = useState<LineSelection | null>(null);
  return (
    <div className="repo-diff-files">
      {files.map((file) => (
        <DiffFileView
          key={`${file.oldPath ?? ''}→${file.path}`}
          file={file}
          layout={layout}
          query={query}
          onViewed={onViewed}
          comments={commentsFor?.(file.path) ?? []}
          onComment={onComment}
          selection={selection?.path === file.path ? selection : null}
          onSelect={setSelection}
        />
      ))}
    </div>
  );
}

interface FileProps {
  file: RepositoryDiffFile & DiffFileReview;
  layout: DiffLayout;
  query: string;
  onViewed?: DiffFilesProps['onViewed'];
  comments: InlineComment[];
  onComment?: DiffFilesProps['onComment'];
  selection: LineSelection | null;
  onSelect: (selection: LineSelection | null) => void;
}

function DiffFileView({ file, layout, query, onViewed, comments, onComment, selection, onSelect }: FileProps) {
  const [open, setOpen] = useState(false);
  const matched = hasMatch(file.hunks, query);
  const shown = open || matched || selection !== null;

  // Comments whose lines are not among those shown are listed above the lines.
  const shownLines = file.hunks.flatMap((h) => h.lines);
  const placed = (c: InlineComment) => shownLines.some((l) => isLine(l, c.side, c.lineEnd));
  const unplaced = comments.filter((c) => !placed(c));

  function pick(side: LineSide, number: number, extend: boolean) {
    if (extend && selection && selection.side === side) {
      onSelect({ path: file.path, side, start: Math.min(selection.start, number), end: Math.max(selection.end, number) });
    } else {
      onSelect({ path: file.path, side, start: number, end: number });
    }
  }

  const lineProps: LineProps = { query, selection, comments, onComment, pick, clear: () => onSelect(null), path: file.path };

  return (
    <details className={`repo-diff-file${file.viewed ? ' repo-diff-file-viewed' : ''}`} open={shown} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="repo-diff-file-head">
        <span className="repo-diff-change">{CHANGE_LABEL[file.change]}</span>
        <span className="mono repo-diff-path">
          {file.oldPath ? (
            <>
              {file.oldPath} <span className="faint">→</span> {file.path}
            </>
          ) : (
            file.path
          )}
        </span>
        {file.focusNote !== undefined && file.focusNote !== null ? (
          <span className="badge badge-review" title={file.focusNote || undefined}>
            Look closely
          </span>
        ) : null}
        {file.outsideScope ? (
          <span className="badge badge-attention" title="The agent did not declare this path in its scope.">
            Outside scope
          </span>
        ) : null}
        {comments.length > 0 ? <span className="badge badge-plain">{plural(comments.length, 'comment')}</span> : null}
        {file.binary ? (
          <span className="faint">Binary</span>
        ) : (
          <span className="repo-diff-counts" aria-label={`${plural(file.insertions, 'line')} added, ${plural(file.deletions, 'line')} removed`}>
            <span className="repo-diff-plus">+{file.insertions}</span> <span className="repo-diff-minus">−{file.deletions}</span>
          </span>
        )}
        {onViewed ? (
          <label className="check repo-diff-viewed" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              checked={file.viewed ?? false}
              onChange={(e) => {
                if (e.target.checked) setOpen(false);
                onViewed(file, e.target.checked);
              }}
            />
            <span>Looked at</span>
          </label>
        ) : null}
      </summary>
      {shown ? (
        <>
          {file.focusNote ? (
            <div className="repo-diff-note repo-diff-focus">
              <span className="faint">The agent asks you to look closely: </span>
              {file.focusNote}
            </div>
          ) : null}
          {unplaced.length > 0 ? (
            <div className="repo-diff-note">
              {unplaced.map((c) => (
                <CommentRow key={c.id} comment={c} asBlock />
              ))}
            </div>
          ) : null}
          {file.binary ? (
            <div className="faint repo-diff-note">A binary file. Its contents are not shown.</div>
          ) : file.hunks.length === 0 ? (
            <div className="faint repo-diff-note">No lines changed (only the name or file mode).</div>
          ) : (
            <div className="repo-diff-scroll">
              <table className={`repo-diff-table${layout === 'split' ? ' repo-diff-split' : ''}`}>
                <tbody>
                  {file.hunks.map((hunk, h) => (
                    <Fragment key={h}>
                      <tr className="repo-diff-hunk">
                        <td colSpan={layout === 'split' ? 4 : 3} className="mono">
                          {hunk.header}
                        </td>
                      </tr>
                      {layout === 'split'
                        ? splitRows(hunk.lines).map((row, r) => <SplitLine key={r} left={row.left} right={row.right} {...lineProps} />)
                        : hunk.lines.map((line, l) => <UnifiedLine key={l} line={line} {...lineProps} />)}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              {file.truncated ? <div className="faint repo-diff-note">Some lines are left out to keep the page quick. The counts above are complete.</div> : null}
            </div>
          )}
        </>
      ) : null}
    </details>
  );
}

interface LineProps {
  path: string;
  query: string;
  selection: LineSelection | null;
  comments: InlineComment[];
  onComment?: DiffFilesProps['onComment'];
  pick: (side: LineSide, number: number, extend: boolean) => void;
  clear: () => void;
}

function Text({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((part, i) =>
        part.match ? (
          <mark key={i} className="repo-diff-match" data-diff-match="">
            {part.text}
          </mark>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

const SIGN = { added: '+', removed: '−', context: ' ' } as const;

/** A line number; a button that picks the line when comments can be left. */
function LineNumber({ line, side, props }: { line: RepositoryDiffLine | null; side: LineSide; props: LineProps }) {
  const number = line === null ? null : side === 'old' ? line.oldLine : line.newLine;
  if (line === null || number === null) return <td className="repo-diff-num mono" />;
  const target = lineTarget(line);
  const pickable = props.onComment && (target?.side === side || line.kind === 'context');
  if (!pickable) return <td className="repo-diff-num mono">{number}</td>;
  return (
    <td className="repo-diff-num mono">
      <button
        type="button"
        className="repo-diff-pick"
        aria-label={`Comment on ${side === 'old' ? 'old ' : ''}line ${number} of ${props.path}`}
        title="Comment on this line. Shift-click to pick several."
        onClick={(e) => props.pick(side, number, e.shiftKey)}
      >
        {number}
      </button>
    </td>
  );
}

function selected(props: LineProps, line: RepositoryDiffLine | null, side: LineSide): boolean {
  const s = props.selection;
  if (!s || !line || s.side !== side) return false;
  const number = side === 'old' ? line.oldLine : line.newLine;
  return number !== null && number >= s.start && number <= s.end && (side === 'old' ? line.kind !== 'added' : line.kind !== 'removed');
}

/** The comments that end on this line, and the form for a new one when the pick ends here. */
function After({ lines, props, columns }: { lines: Array<RepositoryDiffLine | null>; props: LineProps; columns: number }) {
  const here = props.comments.filter((c) => lines.some((l) => l !== null && isLine(l, c.side, c.lineEnd)));
  const s = props.selection;
  const formHere = s !== null && lines.some((l) => l !== null && isLine(l, s.side, s.end));
  if (here.length === 0 && !formHere) return null;
  return (
    <tr className="repo-diff-comments">
      <td colSpan={columns}>
        {here.map((c) => (
          <CommentRow key={c.id} comment={c} />
        ))}
        {formHere && s && props.onComment ? <CommentForm selection={s} onComment={props.onComment} onCancel={props.clear} /> : null}
      </td>
    </tr>
  );
}

function UnifiedLine({ line, ...props }: LineProps & { line: RepositoryDiffLine }) {
  const target = lineTarget(line);
  const isSelected = target !== null && selected(props, line, target.side);
  return (
    <>
      <tr className={`repo-diff-line repo-diff-${line.kind}${isSelected ? ' repo-diff-selected' : ''}`}>
        <LineNumber line={line.kind === 'added' ? null : line} side="old" props={{ ...props, onComment: line.kind === 'removed' ? props.onComment : undefined }} />
        <LineNumber line={line.kind === 'removed' ? null : line} side="new" props={props} />
        <td className="repo-diff-text mono">
          <span className="repo-diff-sign">{SIGN[line.kind]}</span>
          <Text text={line.text} query={props.query} />
        </td>
      </tr>
      <After lines={[line]} props={props} columns={3} />
    </>
  );
}

function SplitLine({ left, right, ...props }: LineProps & { left: RepositoryDiffLine | null; right: RepositoryDiffLine | null }) {
  const cell = (line: RepositoryDiffLine | null, side: LineSide) => {
    const kind = line === null ? 'empty' : line.kind;
    const sel = selected(props, line, side);
    // An unchanged line is on both sides; its matches are marked once, on the right.
    const query = line?.kind === 'context' && side === 'old' ? '' : props.query;
    return (
      <td className={`repo-diff-text mono repo-diff-cell-${kind}${sel ? ' repo-diff-selected' : ''}`}>
        {line ? (
          <>
            <span className="repo-diff-sign">{line.kind === 'context' ? ' ' : SIGN[line.kind]}</span>
            <Text text={line.text} query={query} />
          </>
        ) : null}
      </td>
    );
  };
  // An unchanged line is picked by its new number only, so a pick never covers both sides.
  const oldProps = left?.kind === 'context' ? { ...props, onComment: undefined } : props;
  return (
    <>
      <tr className="repo-diff-line">
        <LineNumber line={left} side="old" props={oldProps} />
        {cell(left, 'old')}
        <LineNumber line={right} side="new" props={props} />
        {cell(right, 'new')}
      </tr>
      <After lines={left === right ? [right] : [left, right]} props={props} columns={4} />
    </>
  );
}

function CommentRow({ comment, asBlock = false }: { comment: InlineComment; asBlock?: boolean }) {
  return (
    <div className="repo-diff-comment">
      <div className="comment-meta">
        <strong>{comment.author}</strong>
        <span>{asBlock ? `on ${comment.side === 'old' ? 'old ' : ''}${linesLabel(comment.lineStart, comment.lineEnd)}, not shown here` : comment.side === 'old' ? `old ${linesLabel(comment.lineStart, comment.lineEnd)}` : linesLabel(comment.lineStart, comment.lineEnd)}</span>
        <span>{timeAgo(comment.createdAt)}</span>
      </div>
      <p className="prose">{comment.body}</p>
    </div>
  );
}

function CommentForm({ selection, onComment, onCancel }: { selection: LineSelection; onComment: NonNullable<DiffFilesProps['onComment']>; onCancel: () => void }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!body.trim() || busy) return;
    setBusy(true);
    const saved = await onComment(selection, body);
    setBusy(false);
    if (saved) {
      setBody('');
      onCancel();
    }
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    }
  }
  return (
    <form
      className="form repo-diff-comment-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="field-hint" htmlFor={`comment-${selection.path}-${selection.side}-${selection.end}`}>
        Comment on {selection.side === 'old' ? 'old ' : ''}
        {linesLabel(selection.start, selection.end)}. The agent reads it with the task.
      </label>
      <textarea id={`comment-${selection.path}-${selection.side}-${selection.end}`} className="textarea" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={onKeyDown} autoFocus />
      <div className="inline-form">
        <button className="button button-primary button-small" type="submit" disabled={!body.trim() || busy}>
          Comment
        </button>
        <button className="button button-quiet button-small" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---- Toolbar ----------------------------------------------------------------

/**
 * Layout, whitespace and search for the diffs inside `container`. Enter and Shift+Enter in
 * the search box move between matches, as the arrow buttons do.
 */
export function DiffToolbar({
  container,
  query,
  onQuery,
  layout,
  onLayout,
  ignoreWhitespace,
  onIgnoreWhitespace,
  children,
}: {
  container: RefObject<HTMLElement | null>;
  query: string;
  onQuery: (query: string) => void;
  layout: DiffLayout;
  onLayout: (layout: DiffLayout) => void;
  ignoreWhitespace: boolean;
  onIgnoreWhitespace: (ignore: boolean) => void;
  children?: ReactNode;
}) {
  const [count, setCount] = useState(0);
  const [current, setCurrent] = useState(0);
  const lastQuery = useRef(query);

  // Recount after every render: files open as they match, and diffs reload.
  useEffect(() => {
    const marks = container.current?.querySelectorAll<HTMLElement>('[data-diff-match]') ?? [];
    if (marks.length !== count) setCount(marks.length);
    if (lastQuery.current !== query) {
      lastQuery.current = query;
      setCurrent(0);
    }
    marks.forEach((mark, i) => mark.classList.toggle('repo-diff-match-current', i === current));
  });

  function go(step: number) {
    const marks = container.current?.querySelectorAll<HTMLElement>('[data-diff-match]') ?? [];
    if (marks.length === 0) return;
    const next = (current + step + marks.length) % marks.length;
    setCurrent(next);
    marks[next]?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }

  return (
    <div className="repo-diff-toolbar">
      {children}
      <Segmented<DiffLayout>
        label="Layout"
        value={layout}
        options={[
          { value: 'unified', label: 'One column' },
          { value: 'split', label: 'Side by side' },
        ]}
        onChange={onLayout}
      />
      <label className="check">
        <input type="checkbox" checked={ignoreWhitespace} onChange={(e) => onIgnoreWhitespace(e.target.checked)} />
        <span>Hide whitespace changes</span>
      </label>
      <div className="repo-diff-find">
        <input
          className="input"
          type="search"
          aria-label="Find in the changes"
          placeholder="Find in the changes"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              go(e.shiftKey ? -1 : 1);
            }
          }}
        />
        {query ? (
          <>
            <span className="faint repo-diff-find-count" aria-live="polite">
              {count === 0 ? 'No matches' : `${Math.min(current + 1, count)} of ${count}`}
            </span>
            <button className="button button-quiet button-small" type="button" disabled={count === 0} onClick={() => go(-1)} aria-label="Previous match">
              ↑
            </button>
            <button className="button button-quiet button-small" type="button" disabled={count === 0} onClick={() => go(1)} aria-label="Next match">
              ↓
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
