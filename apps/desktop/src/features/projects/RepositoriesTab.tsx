// A project's linked repositories, each read with Git: branch, upstream, uncommitted
// changes and the latest commits. Prodometer only reads; it never stages, commits,
// fetches or pushes, so "ahead" and "behind" are as of the person's own last fetch.

import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import type { ProjectDetail, Repository, RepositoryStatus } from '../../domain/types';
import { ErrorNote, Field, Section, fieldError } from '../../ui/components';
import { plural, timeAgo } from '../../ui/format';
import { parseGitHubLink } from '../../ui/githubLink';
import { BRANCH_ICON, BROWSE_ICON, REFRESH_ICON, REPOSITORY_ICON } from '../../ui/icons';
import { Ticker } from '../../ui/Ticker';
import { CommitHistory } from './CommitHistory';
import { RepositoryDiffView } from './RepositoryDiff';

/** A short label and badge class for what Git found. */
export function statusBadge(status: RepositoryStatus | undefined): { label: string; className: string } {
  if (!status) return { label: 'Reading…', className: 'badge badge-plain' };
  switch (status.state) {
    case 'ok': {
      const changes = status.changes;
      if (changes && changes.conflicted > 0) return { label: plural(changes.conflicted, 'conflict'), className: 'badge badge-blocked' };
      const files = changesCount(status);
      if (files > 0) return { label: plural(files, 'uncommitted change'), className: 'badge badge-attention' };
      return { label: 'No uncommitted changes', className: 'badge badge-ok' };
    }
    case 'no_folder':
      return { label: 'No folder', className: 'badge badge-plain' };
    case 'missing':
      return { label: 'Folder not found', className: 'badge badge-blocked' };
    case 'not_repository':
      return { label: 'Not a Git repository', className: 'badge badge-blocked' };
    case 'unsafe':
      return { label: 'Git refused the folder', className: 'badge badge-blocked' };
    case 'git_missing':
      return { label: 'Git not installed', className: 'badge badge-blocked' };
    case 'unavailable':
      return { label: 'Not read', className: 'badge badge-plain' };
    default:
      return { label: 'Could not read', className: 'badge badge-blocked' };
  }
}

/** Files with any uncommitted change. Staged and unstaged can be the same file, so take the larger. */
function changesCount(status: RepositoryStatus): number {
  const c = status.changes;
  if (!c) return 0;
  return Math.max(c.staged, c.unstaged) + c.untracked + c.conflicted;
}

function changesText(status: RepositoryStatus): string {
  const c = status.changes;
  if (!c || changesCount(status) === 0) return 'None';
  const parts: string[] = [];
  if (c.staged > 0) parts.push(`${c.staged} staged`);
  if (c.unstaged > 0) parts.push(`${c.unstaged} changed, not staged`);
  if (c.untracked > 0) parts.push(`${plural(c.untracked, 'new file')} Git does not track yet`);
  if (c.conflicted > 0) parts.push(`${plural(c.conflicted, 'file')} with merge conflicts`);
  return parts.join(' · ');
}

function upstreamText(status: RepositoryStatus): string {
  const upstream = status.upstream;
  if (!upstream) return status.branch ? 'This branch does not track a remote branch' : '—';
  if (upstream.ahead === 0 && upstream.behind === 0) return `Same as ${upstream.name} at your last fetch`;
  const parts: string[] = [];
  if (upstream.ahead > 0) parts.push(`${plural(upstream.ahead, 'commit')} not pushed`);
  if (upstream.behind > 0) parts.push(`${plural(upstream.behind, 'commit')} on ${upstream.name} not pulled`);
  return `${parts.join(' · ')} (as of your last fetch)`;
}

function RepositoryItem({ repository, status, canDiff, onUnlink }: { repository: Repository; status: RepositoryStatus | undefined; canDiff: boolean; onUnlink: () => void }) {
  const badge = statusBadge(status);
  const read = status?.state === 'ok' ? status : null;
  const [comparing, setComparing] = useState(false);
  const upstream = read?.upstream ?? null;
  const remote = repository.remoteUrl ?? read?.remoteUrl ?? null;
  return (
    <li className="repo" aria-label={repository.name}>
      <div className="repo-head">
        <REPOSITORY_ICON className="repo-icon" aria-hidden="true" />
        <div className="row-main">
          <div className="row-title">{repository.name}</div>
          {repository.role ? <div className="row-sub">{repository.role}</div> : null}
        </div>
        <span className={badge.className}>{badge.label}</span>
        <button className="button button-quiet button-small" type="button" title="Removes the link from Prodometer. The repository itself is not touched." aria-label={`Unlink ${repository.name}`} onClick={onUnlink}>
          Unlink
        </button>
      </div>

      <dl className="facts repo-facts">
        <dt>Folder</dt>
        <dd className="mono">
          {repository.localPath ?? <span className="faint">Not on this computer</span>}
          {read?.root && repository.localPath && normalise(read.root) !== normalise(repository.localPath) ? <div className="faint">In the repository at {read.root}</div> : null}
        </dd>
        <dt>Remote</dt>
        <dd className="mono">
          {remote ?? <span className="faint">—</span>}
          {!repository.remoteUrl && read?.remoteUrl ? <span className="faint"> (from Git)</span> : null}
        </dd>
        {read ? (
          <>
            <dt>Branch</dt>
            <dd>
              <span className="repo-branch">
                <BRANCH_ICON className="icon-sm" aria-hidden="true" />
                <span className="mono">{read.branch ?? (read.headHash ? `Detached at ${read.headHash.slice(0, 7)}` : '—')}</span>
              </span>
              {read.defaultBranch && read.branch && read.defaultBranch !== read.branch ? <span className="faint"> · default is {read.defaultBranch}</span> : null}
              <div className="muted">{upstreamText(read)}</div>
            </dd>
            <dt>Uncommitted</dt>
            <dd>{changesText(read)}</dd>
          </>
        ) : null}
      </dl>

      {/* "unavailable" is said once, above the list, not on every repository. */}
      {status && status.state !== 'ok' && status.state !== 'unavailable' && status.message ? (
        <div className={status.state === 'no_folder' ? 'note' : 'note note-attention'}>{status.message}</div>
      ) : null}

      {canDiff && read ? (
        <div className="stack">
          <div>
            <button className="button button-quiet button-small" type="button" aria-expanded={comparing} onClick={() => setComparing((v) => !v)}>
              {comparing ? 'Hide changes' : 'Show changes'}
            </button>
          </div>
          {comparing ? <RepositoryDiffView repositoryId={repository.id} commits={read.recentCommits} hasUpstream={upstream !== null} /> : null}
        </div>
      ) : null}

      {read ? (
        read.recentCommits.length === 0 ? (
          <div className="faint">No commits yet.</div>
        ) : (
          <div>
            <div className="subhead">Commit history</div>
            <CommitHistory commits={read.recentCommits} label={`Commit history of ${repository.name}`} />
          </div>
        )
      ) : null}
    </li>
  );
}

/** Compares folder paths the way the person would: separators and a trailing one ignored. */
function normalise(path: string): string {
  return path.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
}

/** What Git says about each of a project's repositories. The Overview reads the same, so the two share one read. */
export function useRepositoryStatuses(detail: ProjectDetail) {
  const ids = detail.repositories.map((r) => r.id);
  return useLoad(['repositoryStatus', detail.project.id, ids], (c) => Promise.all(ids.map((id) => c.repositoryStatus(id))), { enabled: ids.length > 0, keepPrevious: true });
}

/** The last part of a folder path: C:\work\atlas-web gives atlas-web. */
export function folderName(path: string): string {
  return path.split(/[\\/]+/).filter(Boolean).pop() ?? '';
}

export function RepositoriesTab({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  // The folder window has its own state so that its problems do not read as the form's.
  const picker = useAct();
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const ids = detail.repositories.map((r) => r.id);
  const statuses = useRepositoryStatuses(detail);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [remoteUrl, setRemoteUrl] = useState('');
  /** The name last filled in from a pasted link, so a newer paste may replace it but a typed name is kept. */
  const [autoName, setAutoName] = useState<string | null>(null);

  const byId = new Map((statuses.data ?? []).map((s) => [s.repositoryId, s]));
  const checkedAt = statuses.data?.[0]?.checkedAt;
  const canReadGit = capabilities.data?.localGit ?? false;
  const canBrowse = capabilities.data?.folderPicker ?? false;

  /** Opens the computer's folder window; a cancelled window changes nothing. The name is filled in from the folder only when it is still empty. */
  function browse() {
    void picker.run(
      (c) => c.pickFolder(localPath.trim() || undefined),
      (chosen) => {
        if (chosen === null) return;
        setLocalPath(chosen);
        setName((current) => (current.trim() === '' ? folderName(chosen) : current));
      },
    );
  }

  /** A pasted GitHub address names the repository: the name fills in, unless the person has typed one. */
  function changeRemote(value: string) {
    setRemoteUrl(value);
    const link = parseGitHubLink(value);
    if (link) setName((current) => (current.trim() === '' || current === autoName ? link.repo : current));
    setAutoName(link?.repo ?? null);
  }

  /** Once the person leaves the field, any GitHub address is tidied to https://github.com/owner/repo. */
  function tidyRemote() {
    const link = parseGitHubLink(remoteUrl);
    if (link) setRemoteUrl(link.url);
  }

  function add(event: FormEvent) {
    event.preventDefault();
    const link = parseGitHubLink(remoteUrl);
    const remote = link?.url ?? remoteUrl.trim();
    const linkName = name.trim() || link?.repo || (localPath.trim() ? folderName(localPath) : '');
    void act.run((c) => c.addRepository(detail.project.id, { name: linkName, role, localPath: localPath.trim() || null, remoteUrl: remote || null }), () => {
      setAutoName(null);
      setName('');
      setRole('');
      setLocalPath('');
      setRemoteUrl('');
    });
  }

  return (
    <div className="stack">
      {capabilities.data && !canReadGit ? (
        <div className="note">
          This build cannot run Git, so only the details you enter are shown. Start the browser preview with <span className="mono">npm run dev</span>, or use the desktop app, to see each
          repository&rsquo;s branch, latest commits and uncommitted changes.
        </div>
      ) : null}

      {/* The repositories, and beside them the form to link another (stacked on narrow windows). */}
      <div className="repos-layout">
        <Section
          title={
            <>
              Repositories (<Ticker value={detail.repositories.length} />)
            </>
          }
          flush
          actions={
            canReadGit && ids.length > 0 ? (
              <button className="button button-quiet button-small" type="button" onClick={() => void statuses.refetch()} disabled={statuses.isFetching} title="Read every repository with Git again">
                <REFRESH_ICON className="icon-sm" aria-hidden="true" />
                {statuses.isFetching ? 'Reading…' : 'Read again'}
              </button>
            ) : null
          }
          note={
            <>
              A project can have no repository, or several. Prodometer only ever reads from Git: it never stages, commits, fetches or pushes.
              {canReadGit && checkedAt ? <> Read {timeAgo(checkedAt)}; read again when this window comes back into focus, and every minute.</> : null}
            </>
          }
        >
          {detail.repositories.length === 0 ? <div className="empty">No repository is linked to this project.</div> : null}
          {statuses.error ? <ErrorNote error={statuses.error} /> : null}
          {detail.repositories.length > 0 ? (
            <ul className="repos">
              {detail.repositories.map((repository) => (
                <RepositoryItem key={repository.id} repository={repository} status={byId.get(repository.id)} canDiff={capabilities.data?.repositoryDiff ?? false} onUnlink={() => void act.run((c) => c.removeRepository(repository.id))} />
              ))}
            </ul>
          ) : null}
        </Section>

        <div className="repos-side">
          <Section title="Link a repository">
            <form className="form" onSubmit={add}>
              <Field label="GitHub link" hint="Paste a link and the name fills in. Add a folder as well to see its changes." error={fieldError(act.error, 'remoteUrl')}>
                <input className="input mono" value={remoteUrl} onChange={(e) => changeRemote(e.target.value)} onBlur={tidyRemote} placeholder="https://github.com/owner/repo" />
              </Field>
              <div className="form-row">
                <Field label="Name" hint="Taken from the link or folder when left empty." error={fieldError(act.error, 'name')}>
                  <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label="Role" hint="Such as Frontend or Data import.">
                  <input className="input" value={role} onChange={(e) => setRole(e.target.value)} />
                </Field>
              </div>
              <div className="form-row">
                <Field label="Folder on this computer" hint={canBrowse ? 'Choose it with Browse, or type the full path. Give a folder, a link, or both.' : 'The full path, such as C:\\work\\atlas. Give a folder, a link, or both.'} error={fieldError(act.error, 'localPath')}>
                  <span className="inline-form">
                    <input className="input mono" value={localPath} onChange={(e) => setLocalPath(e.target.value)} />
                    {canBrowse ? (
                      <button className="button button-quiet" type="button" onClick={browse} disabled={picker.busy} title="Choose the folder in a window">
                        <BROWSE_ICON className="icon-sm" aria-hidden="true" />
                        {picker.busy ? 'Choosing…' : 'Browse…'}
                      </button>
                    ) : null}
                  </span>
                </Field>
              </div>
              {picker.busy ? <div className="note">A folder window is open. If it is not in front, click &ldquo;Choose the folder to link&rdquo; on the taskbar.</div> : null}
              <ErrorNote error={picker.error} />
              <ErrorNote error={act.error} fields={['name', 'localPath', 'remoteUrl']} />
              <div>
                <button className="button" type="submit" disabled={act.busy}>
                  Link repository
                </button>
              </div>
            </form>
          </Section>
        </div>
      </div>
    </div>
  );
}
