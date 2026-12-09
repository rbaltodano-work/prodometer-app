import { useState } from 'react';
import { useAct, useLoad, useSampleLoader } from '../../app/client';
import { href, navigate } from '../../app/router';
import type { ProjectSummary } from '../../domain/types';
import { EmptyPage, ErrorNote, Loading, ProgressBar, ProjectStatusBadge } from '../../ui/components';
import { formatDate, plural, timeAgo } from '../../ui/format';
import { ProjectDialog } from './ProjectForm';

export function ProjectTable({ projects }: { projects: ProjectSummary[] }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Project</th>
          <th>Status</th>
          <th>Progress</th>
          <th className="num">Open</th>
          <th className="num">In review</th>
          <th className="num optional">Agents</th>
          <th className="optional">Next milestone</th>
          <th className="optional">Last activity</th>
        </tr>
      </thead>
      <tbody>
        {projects.map((summary) => (
          <tr key={summary.project.id}>
            <td>
              <a className="row-link" href={href(`/projects/${summary.project.id}`)}>
                <div className="row-title">{summary.project.name}</div>
                <div className="row-sub">{summary.project.description || <span className="mono">{summary.project.key}</span>}</div>
              </a>
            </td>
            <td>
              <ProjectStatusBadge status={summary.project.status} /> {summary.blocked > 0 ? <span className="badge badge-blocked">{summary.blocked} blocked</span> : null}
            </td>
            <td>
              <ProgressBar progress={summary.progress} />
            </td>
            <td className="num">{summary.openTasks}</td>
            <td className="num">{summary.inReview > 0 ? <span className="count count-attention">{summary.inReview}</span> : 0}</td>
            <td className="num optional">{summary.activeAgents}</td>
            <td className="optional">
              {summary.nextMilestone ? (
                <>
                  {summary.nextMilestone.title}
                  {summary.nextMilestone.targetDate ? <span className="faint"> · {formatDate(summary.nextMilestone.targetDate)}</span> : null}
                </>
              ) : (
                <span className="faint">None defined</span>
              )}
            </td>
            <td className="optional muted">{summary.lastActivityAt ? timeAgo(summary.lastActivityAt) : <span className="faint">Nothing yet</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Shown wherever a workspace has no projects yet. */
export function FirstProject({ onCreate }: { onCreate: () => void }) {
  const loadSample = useSampleLoader();
  const act = useAct();
  return (
    <EmptyPage title="This workspace has no projects yet">
      <p className="muted">A project holds its tasks, context, repositories, agents and figures. It can have no repository, or several.</p>
      <div className="inline-form">
        <button className="button button-primary" type="button" onClick={onCreate}>
          New project
        </button>
        {loadSample ? (
          <button className="button" type="button" disabled={act.busy} onClick={() => void act.run(() => loadSample(), () => navigate('/'))}>
            Open a sample workspace
          </button>
        ) : null}
      </div>
      {loadSample ? <p className="faint">The sample is invented data in a workspace of its own. It does not touch this one.</p> : null}
      <ErrorNote error={act.error} />
    </EmptyPage>
  );
}

export function ProjectsPage() {
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const projects = useLoad(['projects', showArchived ? 'all' : 'active'], (c) => c.listProjects({ includeArchived: showArchived }));
  const count = projects.data?.length ?? 0;

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Projects</h1>
        <span className="page-summary">{projects.data ? plural(count, 'project') : ''}</span>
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
        {count > 0 ? (
          <div className="section">
            <div className="section-body flush" style={{ paddingTop: 'var(--space-2)' }}>
              <ProjectTable projects={projects.data ?? []} />
            </div>
          </div>
        ) : null}
      </div>
      {creating ? <ProjectDialog onClose={() => setCreating(false)} onSaved={(saved) => navigate(`/projects/${saved.project.id}`)} /> : null}
    </>
  );
}
