// The newest commits of each repository linked to a project, for the project's Overview:
// the same history graph as the Repositories tab, cut to the last few rows, with a link
// there for the rest. Shown only when Git can be read and a repository is linked.

import { useLoad } from '../../app/client';
import { href } from '../../app/router';
import type { ProjectDetail } from '../../domain/types';
import { ErrorNote, Section } from '../../ui/components';
import { BRANCH_ICON } from '../../ui/icons';
import { CommitHistory } from './CommitHistory';
import { statusBadge, useRepositoryStatuses } from './RepositoriesTab';

/** How many of each repository's newest commits the Overview shows. */
const SHOWN = 3;

export function RecentCommitsSection({ detail }: { detail: ProjectDetail }) {
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const statuses = useRepositoryStatuses(detail);
  if (!capabilities.data?.localGit || detail.repositories.length === 0) return null;

  const byId = new Map((statuses.data ?? []).map((s) => [s.repositoryId, s]));
  const several = detail.repositories.length > 1;

  return (
    <Section
      title="Recent commits"
      actions={
        <a className="button button-quiet button-small" href={href(`/projects/${detail.project.id}/repositories`)}>
          All repositories
        </a>
      }
    >
      {statuses.error ? <ErrorNote error={statuses.error} /> : null}
      <div className="stack recent-commits">
        {detail.repositories.map((repository) => {
          const status = byId.get(repository.id);
          const read = status?.state === 'ok' ? status : null;
          return (
            <div key={repository.id}>
              {several || read?.branch ? (
                <div className="recent-commits-head">
                  {several ? <span className="recent-commits-name">{repository.name}</span> : null}
                  {read?.branch ? (
                    <span className="repo-branch">
                      <BRANCH_ICON className="icon-sm" aria-hidden="true" />
                      <span className="mono">{read.branch}</span>
                    </span>
                  ) : null}
                </div>
              ) : null}
              {read ? (
                read.recentCommits.length === 0 ? (
                  <div className="faint">No commits yet.</div>
                ) : (
                  <CommitHistory commits={read.recentCommits} label={`Recent commits of ${repository.name}`} limit={SHOWN} />
                )
              ) : (
                <div className="faint">{statusBadge(status).label}</div>
              )}
            </div>
          );
        })}
      </div>
    </Section>
  );
}
