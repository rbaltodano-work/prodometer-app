// What a task changed: the diff of each commit linked to it, read now from the project's
// linked repositories. The person marks files as looked at, leaves comments on lines (the
// agent reads them with the task), and sees the files the agent asked them to look at
// closely and any changed files outside the scope the agent declared.

import { useRef, useState } from 'react';
import { useAct, useLoad } from '../../app/client';
import { useDiffPreferences } from '../../app/diffPreferences';
import type { CommitChanges, TaskChanges as Changes, TaskDetail } from '../../domain/types';
import { ErrorNote } from '../../ui/components';
import { DiffFiles, DiffToolbar, type InlineComment, type LineSelection } from '../../ui/DiffView';
import { plural, timeAgo } from '../../ui/format';
import { COMMIT_ICON } from '../../ui/icons';

export function TaskChanges({ task }: { task: TaskDetail }) {
  const commits = task.links.filter((l) => l.kind === 'commit');
  // Read at once when the task waits for review; otherwise on request, as each read runs Git.
  const [wanted, setWanted] = useState(task.status === 'in_review');
  if (commits.length === 0) {
    return (
      <div>
        <div className="subhead">Changes</div>
        <p className="faint">No commits are linked, so there are no changes to show. An agent links its commits with link_commit; you can link one below.</p>
      </div>
    );
  }
  return (
    <div>
      <div className="subhead">Changes · {plural(commits.length, 'commit')}</div>
      {wanted ? (
        <ChangesBody task={task} />
      ) : (
        <button className="button button-small" type="button" onClick={() => setWanted(true)}>
          Show the changes
        </button>
      )}
    </div>
  );
}

function ChangesBody({ task }: { task: TaskDetail }) {
  const [prefs, setPrefs] = useDiffPreferences();
  const [query, setQuery] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const act = useAct();
  const changes = useLoad(['taskChanges', task.id, prefs.ignoreWhitespace], (c) => c.taskChanges(task.id, { ignoreWhitespace: prefs.ignoreWhitespace }), { keepPrevious: true });

  if (changes.error) return <ErrorNote error={changes.error} />;
  const data = changes.data;
  if (!data) return <div className="faint">Reading the commits…</div>;

  const files = data.commits.flatMap((c) => c.files);
  const viewed = files.filter((f) => f.viewed).length;
  const insertions = files.reduce((n, f) => n + f.insertions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);

  return (
    <div className="repo-diff" ref={container} aria-label="Changes in this task's commits">
      <div className="repo-diff-summary">
        {plural(files.length, 'file')} · <span className="repo-diff-plus">+{insertions}</span> <span className="repo-diff-minus">−{deletions}</span>
        {files.length > 0 ? ` · ${viewed} of ${files.length} looked at` : null}
        <span className="faint"> · read {timeAgo(data.checkedAt)}</span>
      </div>
      <ScopeNote changes={data} />
      <FocusList changes={data} />
      <DiffToolbar
        container={container}
        query={query}
        onQuery={setQuery}
        layout={prefs.layout}
        onLayout={(layout) => setPrefs({ layout })}
        ignoreWhitespace={prefs.ignoreWhitespace}
        onIgnoreWhitespace={(ignoreWhitespace) => setPrefs({ ignoreWhitespace })}
      />
      <ErrorNote error={act.error} fields={['body', 'lines', 'path']} />
      {data.commits.map((commit) => (
        <CommitBlock
          key={commit.sha}
          task={task}
          commit={commit}
          query={query}
          layout={prefs.layout}
          onViewed={(path, isViewed) => void act.run((c) => c.setFileViewed(task.id, commit.sha, path, isViewed))}
          onComment={(selection, body) =>
            act.run((c) =>
              c.addLineComment(task.id, { repositoryId: commit.repositoryId, commitSha: commit.sha, path: selection.path, side: selection.side, lineStart: selection.start, lineEnd: selection.end }, body),
            )
          }
        />
      ))}
    </div>
  );
}

function ScopeNote({ changes }: { changes: Changes }) {
  if (changes.declaredScope.length === 0) {
    return <div className="faint">The agent declared no scope, so the changed files are not checked against one.</div>;
  }
  const declared = changes.declaredScope.map((p) => (p === '.' ? 'the whole repository' : p)).join(', ');
  if (changes.outsideScope.length === 0) {
    return <div className="faint">Every changed file is inside the scope the agent declared ({declared}).</div>;
  }
  return (
    <div className="note note-attention">
      {plural(changes.outsideScope.length, 'file')} changed outside the scope the agent declared ({declared}):{' '}
      <span className="mono">{changes.outsideScope.slice(0, 8).join(', ')}</span>
      {changes.outsideScope.length > 8 ? ` and ${changes.outsideScope.length - 8} more` : ''}. The scope is what the agent said it would touch; this is a prompt to look, not a finding.
    </div>
  );
}

function FocusList({ changes }: { changes: Changes }) {
  if (changes.focus.length === 0) return null;
  return (
    <div className="panel panel-review">
      <div className="panel-title">The agent asks you to look closely at</div>
      <ul className="plain-list">
        {changes.focus.map((f) => (
          <li key={f.path}>
            <span className="mono">{f.path}</span>
            {f.note ? <span className="grow"> — {f.note}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CommitBlock({
  task,
  commit,
  query,
  layout,
  onViewed,
  onComment,
}: {
  task: TaskDetail;
  commit: CommitChanges;
  query: string;
  layout: 'unified' | 'split';
  onViewed: (path: string, viewed: boolean) => void;
  onComment: (selection: LineSelection, body: string) => Promise<boolean>;
}) {
  const comments = task.comments.filter((c) => c.anchor && c.anchor.commitSha === commit.sha);
  const commentsFor = (path: string): InlineComment[] =>
    comments
      .filter((c) => c.anchor!.path === path)
      .map((c) => ({ id: c.id, side: c.anchor!.side, lineStart: c.anchor!.lineStart, lineEnd: c.anchor!.lineEnd, body: c.body, author: c.authorKind === 'human' ? 'You' : c.authorLabel, createdAt: c.createdAt }));

  return (
    <section className="repo-diff-commit" aria-label={`Commit ${commit.sha.slice(0, 7)}`}>
      <div className="repo-diff-commit-head">
        <COMMIT_ICON className="icon-sm" aria-hidden="true" />
        <span className="mono">{commit.commit?.shortHash ?? commit.sha.slice(0, 7)}</span>
        <span className="grow">{commit.commit?.subject ?? ''}</span>
        {commit.repositoryName ? <span className="faint">{commit.repositoryName}</span> : null}
      </div>
      {commit.state !== 'ok' ? (
        <div className={commit.state === 'not_found' || commit.state === 'no_folder' ? 'note' : 'note note-attention'}>{commit.message}</div>
      ) : commit.files.length === 0 ? (
        <div className="faint">This commit changes no files.</div>
      ) : (
        <DiffFiles files={commit.files} layout={layout} query={query} onViewed={(file, viewed) => onViewed(file.path, viewed)} commentsFor={commentsFor} onComment={onComment} />
      )}
      {commit.omittedFiles > 0 ? <div className="faint">{plural(commit.omittedFiles, 'file')} not listed.</div> : null}
    </section>
  );
}
