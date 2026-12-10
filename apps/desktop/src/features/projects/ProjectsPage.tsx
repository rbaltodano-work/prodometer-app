import { useMemo, useState, type CSSProperties } from 'react';
import { useLoad } from '../../app/client';
import { href, navigate } from '../../app/router';
import { PROJECT_STATUSES, type ProjectSummary } from '../../domain/types';
import { EmptyPage, ErrorNote, Loading, ProgressBar, ProjectStatusBadge } from '../../ui/components';
import { formatDate, timeAgo } from '../../ui/format';
import { PROJECT_ICON } from '../../ui/icons';
import { StatusDots, projectStatusDots } from '../../ui/StatusDots';
import { CountOf, Ticker } from '../../ui/Ticker';
import { ProjectDialog } from './ProjectForm';

/** Projects as cards, each one a link to its project, with a large folder icon; on the Projects page and the Overview. */
export function ProjectCards({ projects }: { projects: ProjectSummary[] }) {
  return (
    <ul className="project-cards">
      {projects.map((summary, index) => (
        // --i is the card's place, which its entrance on the Projects page is timed from (base.css).
        <li key={summary.project.id} style={{ '--i': index } as CSSProperties}>
          <a className="project-card" href={href(`/projects/${summary.project.id}`)}>
            <div className="project-card-head">
              <span className="project-card-folder">
                <PROJECT_ICON className="project-card-icon" aria-hidden="true" />
                <StatusDots dots={projectStatusDots(summary)} className="project-card-dots" />
              </span>
              <div className="project-card-badges">
                <ProjectStatusBadge status={summary.project.status} />
              </div>
            </div>
            <div className="row-link-text">
              <div className="row-title">{summary.project.name}</div>
              <div className="row-sub">{summary.project.description || <span className="mono">{summary.project.key}</span>}</div>
            </div>
            <ProgressBar progress={summary.progress} />
            <dl className="project-card-counts">
              <div>
                <dt>Open</dt>
                <dd><Ticker value={summary.openTasks} /></dd>
              </div>
              <div>
                <dt>In review</dt>
                <dd>{summary.inReview > 0 ? <span className="count count-attention">{summary.inReview}</span> : 0}</dd>
              </div>
              <div>
                <dt>Agents</dt>
                <dd><Ticker value={summary.activeAgents} /></dd>
              </div>
            </dl>
            <div className="project-card-foot">
              <span className="project-card-milestone">
                {summary.nextMilestone ? (
                  <>
                    {summary.nextMilestone.title}
                    {summary.nextMilestone.targetDate ? <span className="faint"> · {formatDate(summary.nextMilestone.targetDate)}</span> : null}
                  </>
                ) : (
                  <span className="faint">No milestone defined</span>
                )}
              </span>
              <span className="faint">{summary.lastActivityAt ? timeAgo(summary.lastActivityAt) : 'Nothing yet'}</span>
            </div>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Shown wherever a workspace has no projects yet. */
export function FirstProject({ onCreate }: { onCreate: () => void }) {
  return (
    <EmptyPage title="This workspace has no projects yet">
      <p className="muted">A project holds its tasks, context, repositories, agents and figures. It can have no repository, or several.</p>
      <div className="inline-form">
        <button className="button button-primary" type="button" onClick={onCreate}>
          New project
        </button>
      </div>
    </EmptyPage>
  );
}

/** Orders projects by stage, in the order of PROJECT_STATUSES (planning first, archived last). The sort is stable, so the incoming order holds within a status. */
export function byStatus(projects: ProjectSummary[]): ProjectSummary[] {
  const rank = (s: ProjectSummary) => PROJECT_STATUSES.indexOf(s.project.status);
  return [...projects].sort((a, b) => rank(a) - rank(b));
}

export function ProjectsPage() {
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const projects = useLoad(['projects', showArchived ? 'all' : 'active'], (c) => c.listProjects({ includeArchived: showArchived }));
  const count = projects.data?.length ?? 0;
  const sorted = useMemo(() => byStatus(projects.data ?? []), [projects.data]);

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Projects</h1>
        <span className="page-summary">{projects.data ? <CountOf count={count} one="project" /> : null}</span>
        <div className="actions">
          <label className="check muted">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Show archived
          </label>
          <button className="button button-primary" type="button" onClick={() => setCreating(true)}>
            New project
          </button>
        </div>
      </header>
      <div className="page-body">
        <ErrorNote error={projects.error} />
        {projects.isPending ? <Loading what="projects" /> : null}
        {projects.data && count === 0 ? <FirstProject onCreate={() => setCreating(true)} /> : null}
        {count > 0 ? <ProjectCards projects={sorted} /> : null}
      </div>
      {creating ? <ProjectDialog onClose={() => setCreating(false)} onSaved={(saved) => navigate(`/projects/${saved.project.id}`)} /> : null}
    </>
  );
}
