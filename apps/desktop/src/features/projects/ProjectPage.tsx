// One project and its eight tabs. The tab is part of the address, so a link can point
// straight at, say, a project's context approvals.

import { useState } from 'react';
import { useBoardBackground, useCustomColors } from '../../app/boardBackground';
import { resetCanvas, useCanvas } from '../../app/projectCanvas';
import { useAct, useLoad } from '../../app/client';
import { href, navigate } from '../../app/router';
import type { Id, ProjectDetail } from '../../domain/types';
import { EmptyPage, ErrorNote, Field, Loading, ProjectStatusBadge, Section, fieldError } from '../../ui/components';
import { ActivityList } from '../activity/ActivityPage';
import { AgentsPanel } from '../agents/AgentsPanel';
import { CommunicationList } from '../communications/Communications';
import { ContextPanel } from '../context/ContextPanel';
import { Board } from '../tasks/Board';
import { ValuePanel } from '../value/ValuePanel';
import { OverviewCanvas, type CanvasBlock } from './OverviewCanvas';
import { ProjectAbout } from './ProjectAbout';
import { ProjectDialog } from './ProjectForm';
import { ProjectReport } from './ProjectReport';
import { ProjectReviewQueue } from './ProjectReviewQueue';
import { ProjectUpNext } from './ProjectUpNext';
import { RecentCommitsSection } from './RecentCommits';
import { RepositoriesTab } from './RepositoriesTab';
import { BACK_ICON } from '../../ui/icons';
import { ProjectColorProvider } from '../../ui/ProjectColor';
import { AmbientArea } from '../../ui/AmbientField';
import { TabIndicator } from '../../ui/TabIndicator';
import { Ticker } from '../../ui/Ticker';


const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'context', label: 'Context' },
  { id: 'repositories', label: 'Repositories' },
  { id: 'agents', label: 'Agents' },
  { id: 'communications', label: 'Communications' },
  { id: 'metrics', label: 'Metrics' },
  { id: 'activity', label: 'Activity' },
] as const;

export function ProjectPage({ projectId, tab }: { projectId: Id; tab: string }) {
  const project = useLoad(['project', projectId], (c) => c.getProject(projectId));
  const proposals = useLoad(['proposals', projectId, 'pending'], (c) => c.listProposals({ projectId, status: 'pending' }));
  const [editing, setEditing] = useState(false);
  // The Tasks tab's background, chosen on its board; each project has its own.
  const [background] = useBoardBackground(projectId);
  const [customColors] = useCustomColors(projectId);
  const [carrying, setCarrying] = useState(false);
  const moved = Object.keys(useCanvas(projectId)).length > 0;

  if (project.isPending) return <Loading what="project" />;
  if (project.error || !project.data) {
    return (
      <div className="page-body">
        <EmptyPage title="This project is not in the current workspace">
          <p className="muted">It may have been deleted, or it belongs to another workspace.</p>
          <a className="button" href={href('/projects')}>
            All projects
          </a>
        </EmptyPage>
      </div>
    );
  }

  const detail = project.data;
  const base = `/projects/${projectId}`;
  const counts: Record<string, number> = { tasks: detail.openTasks, context: proposals.data?.length ?? 0, repositories: detail.repositoryCount, agents: detail.activeAgents };

  return (
    <ProjectColorProvider color={detail.project.color}>
      <header className="page-header project-header">
        <div className="project-header-status">
          <a className="back-link" href={href('/projects')}>
            <BACK_ICON aria-hidden="true" />
            Projects
          </a>
          <ProjectStatusBadge status={detail.project.status} />
        </div>
        <div className="actions">
          {tab === 'overview' && moved ? (
            <button className="button button-quiet" type="button" title="Restore the default Overview layout" onClick={() => resetCanvas(projectId)}>
              Reset layout
            </button>
          ) : null}
          <a className="button button-quiet" href={href(`${base}/communications`, { new: 'request' })}>
            Capture request
          </a>
          <button className="button" type="button" onClick={() => setEditing(true)}>
            Edit
          </button>
          <a className="button button-primary" href={href(`${base}/tasks`, { new: 'task' })}>
            New task
          </a>
        </div>
      </header>

      <nav className="tabs" aria-label="Project sections">
        {TABS.map((item) => (
          <a key={item.id} className="tab" href={href(item.id === 'overview' ? base : `${base}/${item.id}`)} aria-current={tab === item.id ? 'page' : undefined}>
            {item.label}
            {counts[item.id] ? <span className={item.id === 'context' ? 'count count-attention' : 'count'}><Ticker value={counts[item.id] ?? 0} /></span> : null}
          </a>
        ))}
        <TabIndicator active={tab} />
      </nav>

      <AmbientArea pattern={tab === 'tasks' ? background : 'off'} paused={carrying} customColors={customColors}>
        <div className={tab === 'overview' ? 'page-body project-body project-overview' : 'page-body project-body'}>
          {tab === 'overview' ? <OverviewTab detail={detail} /> : null}
          {tab === 'tasks' ? <Board projectId={projectId} onCarrying={setCarrying} /> : null}
          {tab === 'context' ? <ContextPanel projectId={projectId} /> : null}
          {tab === 'repositories' ? <RepositoriesTab detail={detail} /> : null}
          {tab === 'agents' ? <AgentsPanel projectId={projectId} /> : null}
          {tab === 'communications' ? (
            <Section title="Requests and conversations" flush>
              <CommunicationList projectId={projectId} />
            </Section>
          ) : null}
          {tab === 'metrics' ? <ValuePanel projectId={projectId} /> : null}
          {tab === 'activity' ? <ActivityList projectId={projectId} /> : null}
          {TABS.some((item) => item.id === tab) ? null : <div className="empty">There is no such section.</div>}
        </div>
      </AmbientArea>

      {editing ? <ProjectDialog project={detail.project} onClose={() => setEditing(false)} /> : null}
    </ProjectColorProvider>
  );
}

function OverviewTab({ detail }: { detail: ProjectDetail }) {
  const { project } = detail;
  const blocks: CanvasBlock[] = [
    { id: 'commits', label: 'Repositories', content: <RecentCommitsSection detail={detail} /> },
    { id: 'up-next', label: 'My Tasks', content: <ProjectUpNext projectId={project.id} /> },
    { id: 'report', label: 'Progress', content: <ProjectReport detail={detail} /> },
    { id: 'review', label: 'Needs your review', content: <ProjectReviewQueue projectId={project.id} /> },
  ];
  return (
    <div className="stack overview-panel">
      <ProjectAbout project={project} />
      <OverviewCanvas projectId={project.id} blocks={blocks} />
      {/* Not a tile on the board: archiving and deleting stay in one place, at the end. */}
      <DangerSection detail={detail} />
    </div>
  );
}

function DangerSection({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  const { project } = detail;
  const [confirmName, setConfirmName] = useState('');
  const archived = project.status === 'archived';

  return (
    <Section title="Archive or delete">
      <div className="form">
        <div className="inline-form">
          <span className="grow muted">{archived ? 'Archived. It is hidden from the Overview, the board and the Inbox.' : 'Archiving hides the project everywhere and keeps everything in it.'}</span>
          <button className="button" type="button" onClick={() => void act.run((c) => c.updateProject(project.id, { status: archived ? 'active' : 'archived' }))}>
            {archived ? 'Restore' : 'Archive'}
          </button>
        </div>
        <form
          className="inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            void act.run((c) => c.deleteProject(project.id, confirmName), () => navigate('/projects'));
          }}
        >
          <Field label={`To delete it and everything in it for good, type the project name: ${project.name}`} error={fieldError(act.error, 'confirmName')}>
            <input className="input" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} />
          </Field>
          <button className="button button-danger" type="submit" disabled={confirmName.trim() === ''} style={{ alignSelf: 'flex-end' }}>
            Delete project
          </button>
        </form>
        <ErrorNote error={act.error} fields={['confirmName']} />
      </div>
    </Section>
  );
}
