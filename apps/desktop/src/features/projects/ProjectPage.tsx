// One project and its eight tabs. The tab is part of the address, so a link can point
// straight at, say, a project's context approvals.

import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href, navigate } from '../../app/router';
import { PRIORITIES, PROGRESS_METHODS, type Id, type Priority, type Project, type ProjectDetail } from '../../domain/types';
import { EmptyPage, ErrorNote, Field, Loading, ProgressBar, ProjectStatusBadge, Section, fieldError } from '../../ui/components';
import { PRIORITY_LABEL, PROGRESS_METHOD_LABEL, formatDate } from '../../ui/format';
import { ActivityList } from '../activity/ActivityPage';
import { AgentsPanel } from '../agents/AgentsPanel';
import { CommunicationList } from '../communications/Communications';
import { ContextPanel } from '../context/ContextPanel';
import { Board } from '../tasks/Board';
import { ValuePanel } from '../value/ValuePanel';
import { CostComparisonSection } from '../value/CostComparison';
import { ProjectAbout } from './ProjectAbout';
import { ProjectDialog } from './ProjectForm';
import { ProjectUpNext } from './ProjectUpNext';
import { RecentCommitsSection } from './RecentCommits';
import { RepositoriesTab } from './RepositoriesTab';
import { Select } from '../../ui/Select';
import { ReportDialog } from '../reports/ReportDialog';
import { BACK_ICON, PRIORITY_ICON, PROGRESS_METHOD_ICON, enumOptions } from '../../ui/icons';
import { DatePicker } from '../../ui/DatePicker';
import { TabIndicator } from '../../ui/TabIndicator';
import { CountOf, Ticker } from '../../ui/Ticker';

const PRIORITY_OPTIONS = enumOptions(PRIORITIES, PRIORITY_LABEL, PRIORITY_ICON);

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
    <>
      <header className="page-header">
        <a className="back-link" href={href('/projects')}>
          <BACK_ICON aria-hidden="true" />
          Projects
        </a>
        {/* The Overview names the project in its About block; the other tabs keep it for screen readers. */}
        {tab === 'overview' ? null : <h1 className="visually-hidden">{detail.project.name}</h1>}
        <ProjectStatusBadge status={detail.project.status} />
        <div className="actions">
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

      <div className="page-body project-body">
        {tab === 'overview' ? <OverviewTab detail={detail} /> : null}
        {tab === 'tasks' ? <Board projectId={projectId} /> : null}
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

      {editing ? <ProjectDialog project={detail.project} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

function OverviewTab({ detail }: { detail: ProjectDetail }) {
  const { project } = detail;
  return (
    <div className="stack">
      <ProjectAbout project={project}>
        <dl className="facts">
          <dt>Key</dt>
          <dd className="mono">{project.key}</dd>
          <dt>Priority</dt>
          <dd>
            <PriorityPicker project={project} />
          </dd>
          <dt>Due Date</dt>
          <dd>{project.targetDate ? formatDate(project.targetDate) : 'None set'}</dd>
          <dt>Tasks</dt>
          <dd>
            <Ticker value={detail.openTasks} /> open, <Ticker value={detail.inReview} /> in review, <Ticker value={detail.blocked} /> blocked
          </dd>
          <dt>Agents</dt>
          <dd>{detail.activeAgents === 0 ? 'None reporting' : <><CountOf count={detail.activeAgents} one="session" /> reporting</>}</dd>
        </dl>
      </ProjectAbout>
      <div className="columns-2">
        <ProjectUpNext projectId={project.id} />
        <ProgressSection detail={detail} />
      </div>
      <RecentCommitsSection detail={detail} />
      <CostComparisonSection projectId={project.id} />
      <MilestonesSection detail={detail} />
      <DangerSection detail={detail} />
    </div>
  );
}

/** The project's priority as its icon and word; clicking it opens the list to change it. */
function PriorityPicker({ project }: { project: Project }) {
  const act = useAct();
  return (
    <>
      <Select<Priority>
        className={`inline-select priority-${project.priority}`}
        aria-label="Priority"
        title="Click to change the priority"
        value={project.priority}
        options={PRIORITY_OPTIONS}
        onChange={(priority) => void act.run((c) => c.updateProject(project.id, { priority }))}
      />
      <ErrorNote error={act.error} />
    </>
  );
}

function ProgressSection({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  const { project } = detail;
  const [percent, setPercent] = useState(project.manualProgressPct?.toString() ?? '');
  const [reporting, setReporting] = useState(false);

  return (
    <Section
      title="Progress"
      actions={
        <button className="button button-quiet button-small" type="button" onClick={() => setReporting(true)}>
          Make a report
        </button>
      }
      note="A percentage is only shown together with how it was produced. Prodometer never infers progress from commits or activity.">
      <div className="form">
        <ProgressBar progress={detail.progress} />
        <Field label="How progress is worked out">
          <Select
            value={project.progressMethod}
            options={enumOptions(PROGRESS_METHODS, PROGRESS_METHOD_LABEL, PROGRESS_METHOD_ICON)}
            onChange={(progressMethod) => void act.run((c) => c.updateProject(project.id, { progressMethod }))}
          />
        </Field>
        {project.progressMethod === 'manual' ? (
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              void act.run((c) => c.updateProject(project.id, { manualProgressPct: percent.trim() === '' ? null : Number(percent) }));
            }}
          >
            <input className="input" type="number" min={0} max={100} step={1} aria-label="Progress, percent" placeholder="Percent, 0 to 100" value={percent} onChange={(e) => setPercent(e.target.value)} />
            <button className="button" type="submit">
              Set
            </button>
          </form>
        ) : null}
        {project.progressMethod === 'tasks' ? <p className="field-hint">This counts tasks that exist today. It is not an estimate of how much of the whole project is finished.</p> : null}
        <ErrorNote error={act.error} />
      </div>
      {reporting ? <ReportDialog project={project} onClose={() => setReporting(false)} /> : null}
    </Section>
  );
}

function MilestonesSection({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  const [title, setTitle] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [weight, setWeight] = useState('1');

  function add(event: FormEvent) {
    event.preventDefault();
    void act.run((c) => c.addMilestone(detail.project.id, { title, targetDate: targetDate || null, weight: Number(weight) || 1 }), () => {
      setTitle('');
      setTargetDate('');
      setWeight('1');
    });
  }

  return (
    <Section title={<>Milestones (<Ticker value={detail.milestones.length} />)</>}>
      {detail.milestones.length === 0 ? <p className="faint">None defined.</p> : null}
      <ul className="plain-list">
        {detail.milestones.map((milestone) => (
          <li key={milestone.id}>
            <label className="check grow">
              <input type="checkbox" checked={milestone.completedAt !== null} onChange={(e) => void act.run((c) => c.setMilestoneCompleted(milestone.id, e.target.checked))} />
              <span className={milestone.completedAt !== null ? 'done-text' : undefined}>{milestone.title}</span>
            </label>
            <span className="faint">
              weight {milestone.weight}
              {milestone.targetDate ? ` · ${formatDate(milestone.targetDate)}` : ''}
            </span>
            <button className="button button-quiet button-small" type="button" aria-label={`Remove milestone ${milestone.title}`} onClick={() => void act.run((c) => c.removeMilestone(milestone.id))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form className="inline-form" style={{ marginTop: 'var(--space-3)' }} onSubmit={add}>
        <input className="input" aria-label="New milestone" placeholder="Add a milestone" value={title} onChange={(e) => setTitle(e.target.value)} />
        <DatePicker style={{ flex: '0 0 200px' }} aria-label="Target date" value={targetDate} onChange={setTargetDate} />
        <input className="input" style={{ flex: '0 0 72px' }} type="number" min={1} max={100} aria-label="Weight" title="Weight: how much this milestone counts towards progress" value={weight} onChange={(e) => setWeight(e.target.value)} />
        <button className="button" type="submit" disabled={!title.trim()}>
          Add
        </button>
      </form>
      <ErrorNote error={act.error} />
    </Section>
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
