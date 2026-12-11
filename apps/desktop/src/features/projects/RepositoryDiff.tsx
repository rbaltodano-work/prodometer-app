// A linked repository's changes, compared four ways: what the branch would bring to its
// upstream (as Git last fetched it), everything not committed yet, the branch since it left
// the default branch, and one commit. Prodometer never fetches, so the upstream comparison
// says how old Git's copy is. Each file opens on its own; a file's lines are only drawn
// while it is open.

import { useRef, useState } from 'react';
import { useLoad } from '../../app/client';
import { useDiffPreferences } from '../../app/diffPreferences';
import type { DiffSource, Id, RepositoryCommit, RepositoryDiff } from '../../domain/types';
import { ErrorNote } from '../../ui/components';
import { DiffFiles, DiffToolbar } from '../../ui/DiffView';
import { plural, timeAgo } from '../../ui/format';
import { Segmented } from '../../ui/Segmented';
import { Select } from '../../ui/Select';
import { COMMIT_ICON } from '../../ui/icons';

/** "as of your last fetch, 3 h ago", or the plain fact that Git has not fetched since cloning. */
export function fetchedText(diff: Pick<RepositoryDiff, 'fetchedAt'>, now: number = Date.now()): string {
  return diff.fetchedAt === null ? 'as Git has it from the clone (it has not fetched since)' : `as of your last fetch, ${timeAgo(diff.fetchedAt, now)}`;
}

/** What the upstream comparison leaves out, in words; null when nothing is left out. */
export function leftOutText(diff: Pick<RepositoryDiff, 'unstaged' | 'untracked'>): string | null {
  const parts: string[] = [];
  if (diff.unstaged > 0) parts.push(`${plural(diff.unstaged, 'changed file')} not staged`);
  if (diff.untracked > 0) parts.push(`${plural(diff.untracked, 'new file')} Git does not track`);
  return parts.length > 0 ? `Not included: ${parts.join(' and ')}. Stage them to see them here, or choose Uncommitted.` : null;
}

/** One sentence on what is compared with what. */
export function comparedText(diff: RepositoryDiff): string {
  switch (diff.source) {
    case 'upstream':
      return `Your branch and staged changes, compared with ${diff.base} ${fetchedText(diff)}. Prodometer does not fetch; run git fetch to bring it up to date.`;
    case 'uncommitted':
      return diff.base === 'HEAD' ? 'Everything not committed yet, staged or not, and new files, compared with your last commit.' : 'Everything in the folder, compared with an empty repository: nothing is committed yet.';
    case 'branch':
      return `This branch's commits since it left ${diff.base}. Uncommitted work is not included.`;
    case 'commit':
      return diff.commit ? `${diff.commit.subject} — ${diff.commit.author}, ${timeAgo(diff.commit.committedAt)}, compared with ${diff.base}.` : `One commit, compared with ${diff.base}.`;
  }
}

const NOTHING: Record<DiffSource, string> = {
  upstream: 'No differences: what is staged matches the upstream.',
  uncommitted: 'Nothing uncommitted: the folder matches your last commit.',
  branch: 'No commits on this branch since it left the default branch.',
  commit: 'This commit changes no files.',
};

const SOURCE_LABEL: Record<DiffSource, string> = { upstream: 'Not pushed', uncommitted: 'Uncommitted', branch: 'This branch', commit: 'One commit' };

export function RepositoryDiffView({ repositoryId, commits = [], hasUpstream = true }: { repositoryId: Id; commits?: RepositoryCommit[]; hasUpstream?: boolean }) {
  const [source, setSource] = useState<DiffSource>(hasUpstream ? 'upstream' : 'uncommitted');
  const [commit, setCommit] = useState<string>(commits[0]?.hash ?? '');
  const [prefs, setPrefs] = useDiffPreferences();
  const [query, setQuery] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const request = { source, commit: source === 'commit' ? commit : undefined, ignoreWhitespace: prefs.ignoreWhitespace };
  const ready = source !== 'commit' || commit !== '';
  const diff = useLoad(['repositoryDiff', repositoryId, request], (c) => c.repositoryDiff(repositoryId, request), { keepPrevious: true, enabled: ready });

  const sources = (['upstream', 'uncommitted', 'branch', 'commit'] as const).filter((s) => (s !== 'upstream' || hasUpstream) && (s !== 'commit' || commits.length > 0));
  const d = diff.data;
  const label = d && d.state === 'ok' && d.source === source ? `Changes: ${SOURCE_LABEL[source].toLowerCase()}${source === 'upstream' ? ` against ${d.base}` : ''}` : 'Changes';

  return (
    <div className="repo-diff" aria-label={label} ref={container}>
      <div className="repo-diff-toolbar">
        <Segmented<DiffSource> label="What to compare" value={source} options={sources.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))} onChange={setSource} />
        {source === 'commit' ? (
          <Select
            style={{ flex: '1 1 16rem', minWidth: 0 }}
            aria-label="Commit"
            value={commit}
            options={commits.map((c) => ({ value: c.hash, label: `${c.shortHash} ${c.subject}`, icon: COMMIT_ICON }))}
            onChange={setCommit}
          />
        ) : null}
      </div>
      <DiffToolbar
        container={container}
        query={query}
        onQuery={setQuery}
        layout={prefs.layout}
        onLayout={(layout) => setPrefs({ layout })}
        ignoreWhitespace={prefs.ignoreWhitespace}
        onIgnoreWhitespace={(ignoreWhitespace) => setPrefs({ ignoreWhitespace })}
      />
      {diff.error ? <ErrorNote error={diff.error} /> : null}
      {!d ? (
        <div className="faint">Comparing…</div>
      ) : d.state !== 'ok' ? (
        <div className={['no_upstream', 'no_folder', 'no_base', 'no_commits'].includes(d.state) ? 'note' : 'note note-attention'}>{d.message}</div>
      ) : (
        <DiffResult diff={d} query={query} layout={prefs.layout} />
      )}
    </div>
  );
}

function DiffResult({ diff, query, layout }: { diff: RepositoryDiff; query: string; layout: 'unified' | 'split' }) {
  const insertions = diff.files.reduce((n, f) => n + f.insertions, 0);
  const deletions = diff.files.reduce((n, f) => n + f.deletions, 0);
  const leftOut = diff.source === 'upstream' ? leftOutText(diff) : null;
  return (
    <>
      <div className="muted">{comparedText(diff)}</div>
      {leftOut ? <div className="faint">{leftOut}</div> : null}
      {diff.files.length === 0 ? (
        <div className="empty">{NOTHING[diff.source]}</div>
      ) : (
        <>
          <div className="repo-diff-summary">
            {plural(diff.files.length + diff.omittedFiles, 'file')} · <span className="repo-diff-plus">+{insertions}</span> <span className="repo-diff-minus">−{deletions}</span>
            {diff.omittedFiles > 0 ? <span className="faint"> · {plural(diff.omittedFiles, 'file')} not listed</span> : null}
          </div>
          <DiffFiles files={diff.files} layout={layout} query={query} />
        </>
      )}
    </>
  );
}
