// A linked repository's branch and staged changes compared with its upstream branch, as Git
// last fetched it. Prodometer never fetches, so the comparison says how old that copy is.
// Each file opens on its own; a file's lines are only drawn while it is open.

import { useState } from 'react';
import { useLoad } from '../../app/client';
import type { Id, RepositoryDiff, RepositoryDiffFile } from '../../domain/types';
import { ErrorNote } from '../../ui/components';
import { plural, timeAgo } from '../../ui/format';

const CHANGE_LABEL: Record<RepositoryDiffFile['change'], string> = { added: 'Added', removed: 'Deleted', modified: 'Changed', renamed: 'Renamed' };

/** "as of your last fetch, 3 h ago", or the plain fact that Git has not fetched since cloning. */
export function fetchedText(diff: Pick<RepositoryDiff, 'fetchedAt'>, now: number = Date.now()): string {
  return diff.fetchedAt === null ? 'as Git has it from the clone (it has not fetched since)' : `as of your last fetch, ${timeAgo(diff.fetchedAt, now)}`;
}

/** What the diff leaves out, in words; null when nothing is left out. */
export function leftOutText(diff: Pick<RepositoryDiff, 'unstaged' | 'untracked'>): string | null {
  const parts: string[] = [];
  if (diff.unstaged > 0) parts.push(`${plural(diff.unstaged, 'changed file')} not staged`);
  if (diff.untracked > 0) parts.push(`${plural(diff.untracked, 'new file')} Git does not track`);
  return parts.length > 0 ? `Not included: ${parts.join(' and ')}. Stage them to see them here.` : null;
}

function DiffFile({ file }: { file: RepositoryDiffFile }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="repo-diff-file" onToggle={(e) => setOpen(e.currentTarget.open)}>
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
        {file.binary ? (
          <span className="faint">Binary</span>
        ) : (
          <span className="repo-diff-counts" aria-label={`${plural(file.insertions, 'line')} added, ${plural(file.deletions, 'line')} removed`}>
            <span className="repo-diff-plus">+{file.insertions}</span> <span className="repo-diff-minus">−{file.deletions}</span>
          </span>
        )}
      </summary>
      {open ? (
        file.binary ? (
          <div className="faint repo-diff-note">A binary file. Its contents are not shown.</div>
        ) : file.hunks.length === 0 ? (
          <div className="faint repo-diff-note">No lines changed (only the name or file mode).</div>
        ) : (
          <div className="repo-diff-scroll">
            <table className="repo-diff-table">
              <tbody>
                {file.hunks.map((hunk, h) => [
                  <tr key={`h${h}`} className="repo-diff-hunk">
                    <td colSpan={3} className="mono">
                      {hunk.header}
                    </td>
                  </tr>,
                  ...hunk.lines.map((line, l) => (
                    <tr key={`${h}-${l}`} className={`repo-diff-line repo-diff-${line.kind}`}>
                      <td className="repo-diff-num mono">{line.oldLine ?? ''}</td>
                      <td className="repo-diff-num mono">{line.newLine ?? ''}</td>
                      <td className="repo-diff-text mono">
                        <span className="repo-diff-sign">{line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}</span>
                        {line.text}
                      </td>
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
            {file.truncated ? <div className="faint repo-diff-note">Some lines are left out to keep the page quick. The counts above are complete.</div> : null}
          </div>
        )
      ) : null}
    </details>
  );
}

export function RepositoryDiffView({ repositoryId }: { repositoryId: Id }) {
  const diff = useLoad(['repositoryDiff', repositoryId], (c) => c.repositoryDiff(repositoryId), { keepPrevious: true });
  if (diff.error) return <ErrorNote error={diff.error} />;
  const d = diff.data;
  if (!d) return <div className="faint">Comparing…</div>;
  if (d.state !== 'ok') return <div className={d.state === 'no_upstream' || d.state === 'no_folder' ? 'note' : 'note note-attention'}>{d.message}</div>;

  const insertions = d.files.reduce((n, f) => n + f.insertions, 0);
  const deletions = d.files.reduce((n, f) => n + f.deletions, 0);
  const leftOut = leftOutText(d);
  return (
    <div className="repo-diff" aria-label={`Changes against ${d.base}`}>
      <div className="muted">
        Your branch and staged changes, compared with <span className="mono">{d.base}</span> {fetchedText(d)}. Prodometer does not fetch; run git fetch to bring it up to date.
      </div>
      {leftOut ? <div className="faint">{leftOut}</div> : null}
      {d.files.length === 0 ? (
        <div className="empty">No differences: what is staged matches {d.base}.</div>
      ) : (
        <>
          <div className="repo-diff-summary">
            {plural(d.files.length + d.omittedFiles, 'file')} · <span className="repo-diff-plus">+{insertions}</span> <span className="repo-diff-minus">−{deletions}</span>
            {d.omittedFiles > 0 ? <span className="faint"> · {plural(d.omittedFiles, 'file')} not listed</span> : null}
          </div>
          <div className="repo-diff-files">
            {d.files.map((file) => (
              <DiffFile key={`${file.oldPath ?? ''}→${file.path}`} file={file} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
