import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href, navigate } from '../../app/router';
import { placeShown, useStageOrder } from '../../app/stageOrder';
import type { ProjectStatus, ProjectSummary } from '../../domain/types';
import { EmptyPage, ErrorNote, Loading, ProgressBar, ProjectStatusBadge } from '../../ui/components';
import { PROJECT_STATUS_LABEL, formatDate, timeAgo } from '../../ui/format';
import { useElasticFollow } from '../../ui/elasticFollow';
import { ReorderList } from '../../ui/ReorderList';
import { StatusDots, projectStatusDots } from '../../ui/StatusDots';
import { CountOf, Ticker } from '../../ui/Ticker';
import { ProjectDialog } from './ProjectForm';
import { ProjectFolder } from './ProjectFolder';

/**
 * Projects as cards, each one a link to its project, with a large folder icon; on the
 * Projects page and the Overview. The name is the link and covers the whole card (app.css),
 * so the folder can be a button of its own above it: it picks the folder's colour.
 */
export function ProjectCards({ projects, label }: { projects: ProjectSummary[]; label?: string }) {
  const act = useAct();
  return (
    <>
    <ErrorNote error={act.error} />
    <ul className="project-cards" aria-label={label}>
      {projects.map((summary, index) => (
        // --i is the card's place, which its entrance on the Projects page is timed from (base.css).
        <li key={summary.project.id} style={{ '--i': index } as CSSProperties}>
          <div className="project-card">
            <div className="project-card-head">
              <span className="project-card-folder">
                <ProjectFolder project={summary.project} act={act} iconClassName="project-card-icon" />
                <StatusDots dots={projectStatusDots(summary)} className="project-card-dots" />
              </span>
              <div className="project-card-badges">
                <ProjectStatusBadge status={summary.project.status} />
              </div>
            </div>
            <div className="row-link-text">
              <div className="row-title">
                <a className="project-card-link" href={href(`/projects/${summary.project.id}`)}>
                  {summary.project.name}
                </a>
              </div>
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
          </div>
        </li>
      ))}
    </ul>
    </>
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

export interface StageSection {
  status: ProjectStatus;
  projects: ProjectSummary[];
}

/** The projects split by stage, the stages in `order`. A stage with no projects has no section. The incoming order holds within a stage. */
export function groupByStage(projects: readonly ProjectSummary[], order: readonly ProjectStatus[]): StageSection[] {
  return order
    .map((status) => ({ status, projects: projects.filter((summary) => summary.project.status === status) }))
    .filter((section) => section.projects.length > 0);
}

/**
 * The projects in one section per stage, each headed by its name over a line. The name is the
 * handle: drag it, or press Alt+↑ / Alt+↓ on it, to put the stage elsewhere. The order is the
 * person's own (app/stageOrder.ts), and the status drop-down in the project form follows it.
 */
function ProjectStages({ projects }: { projects: ProjectSummary[] }) {
  const workspaces = useLoad(['workspaces'], (c) => c.listWorkspaces());
  const [order, saveOrder] = useStageOrder(workspaces.data?.activeId);
  const sections = useMemo(() => groupByStage(projects, order), [projects, order]);
  const [settled, setSettled] = useState(false);
  return (
    <ReorderList
      className="stage-list"
      aria-label="Project stages"
      items={sections}
      idOf={(section) => section.status}
      nameOf={(section) => PROJECT_STATUS_LABEL[section.status]}
      // Only the stages shown can be moved; the others stay where they were (placeShown).
      onReorder={(ids, moved) => saveOrder(placeShown(order, ids as ProjectStatus[], moved as ProjectStatus))}
      itemProps={() => ({ className: 'stage' })}
      renderItem={(section, handle) => (
        <>
          <h2 className="stage-head">
            <button type="button" className="stage-name" title="Drag to move this stage, or press Alt+↑ or Alt+↓" {...handle}>
              {PROJECT_STATUS_LABEL[section.status]}
            </button>
            <span className="stage-count faint">{section.projects.length}</span>
          </h2>
          <ProjectCards projects={section.projects} label={PROJECT_STATUS_LABEL[section.status]} />
        </>
      )}
      // The whole section is picked up, cards and all, and the others slide aside for it.
      carry="item"
      renderOverlay={(section) => <CarriedStage section={section} />}
      // Moving a section in the page makes the browser start the entrance animations of what is
      // inside it again. Once the person touches the list those are switched off (app.css).
      data-settled={settled || undefined}
      onPointerDownCapture={() => setSettled(true)}
      onKeyDownCapture={(event) => event.altKey && setSettled(true)}
    />
  );
}

/**
 * The section as it is carried: the heading leads, and the project cards trail it on springs,
 * each a little later and softer than the one before (ui/elasticFollow.ts). It is a copy for
 * the eye only, so it is hidden from the screen reader and inert.
 */
function CarriedStage({ section }: { section: StageSection }) {
  const ref = useRef<HTMLDivElement>(null);
  useElasticFollow(ref, '.project-cards > li');
  return (
    // data-layout="none": the cards move every frame; layout motion should leave them be.
    <div ref={ref} className="stage-carried" data-layout="none" inert aria-hidden="true">
      <div className="stage-head">
        <span className="stage-name">{PROJECT_STATUS_LABEL[section.status]}</span>
        <span className="stage-count faint">{section.projects.length}</span>
      </div>
      <ProjectCards projects={section.projects} />
    </div>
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
        {projects.data && count > 0 ? <ProjectStages projects={projects.data} /> : null}
      </div>
      {creating ? <ProjectDialog onClose={() => setCreating(false)} onSaved={(saved) => navigate(`/projects/${saved.project.id}`)} /> : null}
    </>
  );
}
