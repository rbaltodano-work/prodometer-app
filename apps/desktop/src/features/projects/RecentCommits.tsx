// The Overview's repositories use the same commit history graph as the Repositories tab.
// Linked repositories are listed even when Git is unavailable.

import { useLoad } from '../../app/client';
import { href } from '../../app/router';
import type { ProjectDetail } from '../../domain/types';
import { ErrorNote, Section } from '../../ui/components';
import { BRANCH_ICON, REPOSITORY_ICON } from '../../ui/icons';
import { CommitHistory } from './CommitHistory';
import { statusBadge, useRepositoryStatuses } from './RepositoriesTab';

export function RecentCommitsSection({ detail }: { detail: ProjectDetail }) {
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const statuses = useRepositoryStatuses(detail);

  const byId = new Map((statuses.data ?? []).map((s) => [s.repositoryId, s]));
  const canReadGit = capabilities.data?.localGit;

  return (
    <Section title={<a className="overview-module-link" href={href(`/projects/${detail.project.id}/repositories`)}>Repositories</a>}>
      {canReadGit && statuses.error ? <ErrorNote error={statuses.error} /> : null}
      {detail.repositories.length === 0 ? <p className="faint">No repositories linked.</p> : null}
      <div className="stack recent-commits">
        {detail.repositories.map((repository) => {
          const status = canReadGit ? byId.get(repository.id) : undefined;
          const read = status?.state === 'ok' ? status : null;
          const badge = statusBadge(status);
          return (
            <div className="overview-repository" key={repository.id}>
              <div className="repo-head">
                <REPOSITORY_ICON className="repo-icon" aria-hidden="true" />
                <div className="row-main">
                  <div className="row-title">{repository.name}</div>
                  {repository.role ? <div className="row-sub">{repository.role}</div> : null}
                </div>
              </div>
              {read ? (
                <div className="overview-repo-state">
                  {read.branch ? (
                    <span className="repo-branch">
                      <BRANCH_ICON className="icon-sm" aria-hidden="true" />
                      <span className="mono">{read.branch}</span>
                    </span>
                  ) : null}
                  <span className={badge.className}>{badge.label}</span>
                </div>
              ) : null}
              {read ? (
                read.recentCommits.length === 0 ? (
                  <div className="faint">No commits yet.</div>
                ) : (
                  <CommitHistory commits={read.recentCommits} label={`Commit history of ${repository.name}`} diffRepositoryId={capabilities.data?.repositoryDiff ? repository.id : undefined} />
                )
              ) : canReadGit && repository.localPath ? (
                <div className="faint">{badge.label}</div>
              ) : null}
            </div>
          );
        })}
      </div>
    </Section>
  );
}
