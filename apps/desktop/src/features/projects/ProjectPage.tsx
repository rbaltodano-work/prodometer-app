// One project and its eight tabs. The tab is part of the address, so a link can point
// straight at, say, a project's context approvals.

import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href, navigate } from '../../app/router';
import { PROGRESS_METHODS, type Id, type ProgressMethod, type ProjectDetail } from '../../domain/types';
import { EmptyPage, ErrorNote, Field, Loading, ProgressBar, ProjectStatusBadge, Section, fieldError } from '../../ui/components';
import { PRIORITY_LABEL, PROGRESS_METHOD_LABEL, formatDate, plural } from '../../ui/format';
import { ActivityList } from '../activity/ActivityPage';
import { AgentsPanel } from '../agents/AgentsPanel';
import { CommunicationList } from '../communications/Communications';
import { ContextPanel } from '../context/ContextPanel';
import { Board } from '../tasks/Board';
import { ValuePanel } from '../value/ValuePanel';
import { ProjectDialog } from './ProjectForm';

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
        <h1 className="page-title">{detail.project.name}</h1>
        <ProjectStatusBadge status={detail.project.status} />
        <span className="page-summary">{detail.project.description}</span>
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
            {counts[item.id] ? <span className={item.id === 'context' ? 'count count-attention' : 'count'}>{counts[item.id]}</span> : null}
          </a>
        ))}
      </nav>

      <div className="page-body">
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
      <div className="columns-2">
        <Section title="About">
          <dl className="facts">
            <dt>Purpose</dt>
            <dd className="prose">{project.businessPurpose || <span className="faint">Not written</span>}</dd>
            <dt>Key</dt>
            <dd className="mono">{project.key}</dd>
            <dt>Priority</dt>
            <dd>{PRIORITY_LABEL[project.priority]}</dd>
            <dt>Dates</dt>
            <dd>
              {project.startDate ? formatDate(project.startDate) : 'No start date'} to {project.targetDate ? formatDate(project.targetDate) : 'no target date'}
            </dd>
            <dt>Tasks</dt>
            <dd>
              {detail.openTasks} open, {detail.inReview} in review, {detail.blocked} blocked
            </dd>
            <dt>Agents</dt>
            <dd>{detail.activeAgents === 0 ? 'None reporting' : `${plural(detail.activeAgents, 'session')} reporting`}</dd>
          </dl>
        </Section>
        <ProgressSection detail={detail} />
      </div>
      <MilestonesSection detail={detail} />
      <DangerSection detail={detail} />
    </div>
  );
}

function ProgressSection({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  const { project } = detail;
  const [percent, setPercent] = useState(project.manualProgressPct?.toString() ?? '');

  return (
    <Section title="Progress" note="A percentage is only shown together with how it was produced. Houston never infers progress from commits or activity.">
      <div className="form">
        <ProgressBar progress={detail.progress} />
        <Field label="How progress is worked out">
          <select className="select" value={project.progressMethod} onChange={(e) => void act.run((c) => c.updateProject(project.id, { progressMethod: e.target.value as ProgressMethod }))}>
            {PROGRESS_METHODS.map((m) => (
              <option key={m} value={m}>
                {PROGRESS_METHOD_LABEL[m]}
              </option>
            ))}
          </select>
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
    <Section title={`Milestones (${detail.milestones.length})`}>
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
        <input className="input" style={{ flex: '0 0 140px' }} type="date" aria-label="Target date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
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

function RepositoriesTab({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [remoteUrl, setRemoteUrl] = useState('');

  function add(event: FormEvent) {
    event.preventDefault();
    void act.run((c) => c.addRepository(detail.project.id, { name, role, localPath: localPath || null, remoteUrl: remoteUrl || null }), () => {
      setName('');
      setRole('');
      setLocalPath('');
      setRemoteUrl('');
    });
  }

  return (
    <div className="stack">
      {capabilities.data && !capabilities.data.localGit ? (
        <div className="note">
          The desktop app reads each repository&rsquo;s branch, recent commits and uncommitted changes, and never writes to it. The browser preview cannot read your disk, so only the details you
          enter are shown.
        </div>
      ) : null}

      <Section title={`Repositories (${detail.repositories.length})`} flush note="A project can have no repository, or several. Houston only ever reads from Git.">
        {detail.repositories.length === 0 ? <div className="empty">No repository is linked to this project.</div> : null}
        {detail.repositories.length > 0 ? (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Folder on this computer</th>
                <th className="optional">Remote</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {detail.repositories.map((repository) => (
                <tr key={repository.id}>
                  <td className="row-title">{repository.name}</td>
                  <td>{repository.role || <span className="faint">—</span>}</td>
                  <td className="mono">{repository.localPath ?? <span className="faint">Not on this computer</span>}</td>
                  <td className="mono optional">{repository.remoteUrl ?? <span className="faint">—</span>}</td>
                  <td className="num">
                    <button
                      className="button button-quiet button-small"
                      type="button"
                      title="Removes the link from Houston. The repository itself is not touched."
                      aria-label={`Unlink ${repository.name}`}
                      onClick={() => void act.run((c) => c.removeRepository(repository.id))}
                    >
                      Unlink
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Section>

      <Section title="Link a repository">
        <form className="form" onSubmit={add}>
          <div className="form-row">
            <Field label="Name" error={fieldError(act.error, 'name')}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <Field label="Role" hint="Such as Frontend or Data import.">
              <input className="input" value={role} onChange={(e) => setRole(e.target.value)} />
            </Field>
          </div>
          <div className="form-row">
            <Field label="Folder on this computer" error={fieldError(act.error, 'localPath')}>
              <input className="input mono" value={localPath} onChange={(e) => setLocalPath(e.target.value)} />
            </Field>
            <Field label="Remote address" hint="Give a folder, a remote address, or both." error={fieldError(act.error, 'remoteUrl')}>
              <input className="input mono" value={remoteUrl} onChange={(e) => setRemoteUrl(e.target.value)} />
            </Field>
          </div>
          <ErrorNote error={act.error} fields={['name', 'localPath', 'remoteUrl']} />
          <div>
            <button className="button" type="submit" disabled={act.busy}>
              Link repository
            </button>
          </div>
        </form>
      </Section>
    </div>
  );
}
