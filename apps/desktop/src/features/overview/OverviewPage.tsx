// The Overview answers, in one screen: what exists, what needs me, what are the agents
// doing, what happened, and what is it worth. Every list says how it was produced.

import { useMemo, useState } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href, navigate, setQuery, useRoute } from '../../app/router';
import type { Task } from '../../domain/types';
import { ErrorNote, Loading, SessionBadge } from '../../ui/components';
import { plural } from '../../ui/format';
import { ActivityRows } from '../activity/ActivityPage';
import { lastReported } from '../agents/AgentsPanel';
import { NotificationRows } from '../inbox/InboxPage';
import { ProjectDialog } from '../projects/ProjectForm';
import { TaskCardFace, type MoveChoice } from '../tasks/TaskCard';
import { FirstProject, ProjectTable } from '../projects/ProjectsPage';
import { ValueFigures } from '../value/ValuePanel';

export function OverviewPage() {
  const overview = useLoad(['overview'], (c) => c.getOverview());
  const [creating, setCreating] = useState(false);
  const data = overview.data;

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Overview</h1>
        <span className="page-summary">
          {data ? `${plural(data.projects.length, 'project')} · ${data.openNotificationCount === 0 ? 'nothing is waiting on you' : `${plural(data.openNotificationCount, 'item')} waiting on you`}` : ''}
        </span>
        <div className="actions">
          <a className="button button-quiet" href={href('/', { new: 'request' })}>
            Capture request
          </a>
          <a className="button button-primary" href={href('/', { new: 'task' })}>
            New task
          </a>
        </div>
      </header>

      <div className="page-body">
        <ErrorNote error={overview.error} />
        {overview.isPending ? <Loading what="overview" /> : null}
        {data && data.projects.length === 0 ? <FirstProject onCreate={() => setCreating(true)} /> : null}

        {data && data.projects.length > 0 ? (
          <div className="widget-grid">
            <section className="widget widget-wide" aria-labelledby="w-projects">
              <div className="widget-header">
                <h2 className="widget-title" id="w-projects">
                  Projects
                </h2>
                <a className="link" href={href('/projects')}>
                  All projects
                </a>
              </div>
              <div className="widget-body">
                <ProjectTable projects={data.projects} />
              </div>
            </section>

            <section className="widget widget-wide" aria-labelledby="w-due">
              <div className="widget-header">
                <h2 className="widget-title" id="w-due">
                  Due soonest
                </h2>
                <a className="link" href={href('/tasks')}>
                  Board
                </a>
              </div>
              <div className="widget-body">
                <DueSoonest />
              </div>
              <div className="widget-note">The three open tasks with the earliest due dates, overdue first. Tasks without a due date are not shown.</div>
            </section>

            <section className="widget" aria-labelledby="w-inbox">
              <div className="widget-header">
                <h2 className="widget-title" id="w-inbox">
                  Needs you
                </h2>
                {data.openNotificationCount > 0 ? <span className="count count-attention">{data.openNotificationCount}</span> : null}
                <a className="link" href={href('/inbox')}>
                  Inbox
                </a>
              </div>
              <div className="widget-body">
                {data.notifications.length === 0 ? <div className="empty">Nothing is waiting on you.</div> : null}
                <NotificationRows items={data.notifications} compact />
              </div>
              {data.openNotificationCount > data.notifications.length ? <div className="widget-note">Showing {data.notifications.length} of {data.openNotificationCount}. The rest are in the Inbox.</div> : null}
            </section>

            <section className="widget" aria-labelledby="w-agents">
              <div className="widget-header">
                <h2 className="widget-title" id="w-agents">
                  Agents
                </h2>
              </div>
              <div className="widget-body">
                {data.agents.length === 0 ? <div className="empty">No agent has an open session.</div> : null}
                <ul className="rows">
                  {data.agents.map((agent) => (
                    <li key={agent.id}>
                      <a className="row" href={href(`/projects/${agent.projectId}/agents`)}>
                        <div className="row-main">
                          <div className="row-title">{agent.agentName}</div>
                          <div className="row-sub">
                            {agent.projectName}
                            {agent.taskDisplayId ? ` · ${agent.taskDisplayId}` : ''} · {lastReported(agent)}
                          </div>
                        </div>
                        <div className="row-meta">
                          <SessionBadge state={agent.state} />
                        </div>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="widget-note">Status is what each agent reported. Houston does not observe agents directly.</div>
            </section>

            <section className="widget widget-wide" aria-labelledby="w-activity">
              <div className="widget-header">
                <h2 className="widget-title" id="w-activity">
                  Recent activity
                </h2>
                <a className="link" href={href('/activity')}>
                  Timeline
                </a>
              </div>
              <div className="widget-body">
                {data.recentActivity.length === 0 ? <div className="empty">Nothing has happened yet.</div> : null}
                <ActivityRows events={data.recentActivity} />
              </div>
            </section>

            <section className="widget widget-wide" aria-labelledby="w-value">
              <div className="widget-header">
                <h2 className="widget-title" id="w-value">
                  Business value
                </h2>
                <span className="faint">
                  {data.value.horizon.start.slice(0, 4)}, all projects
                </span>
              </div>
              <ValueFigures summary={data.value} />
              <div className="widget-note">Projected and verified amounts are never added together. A vendor quote is a comparison, not a saving.</div>
            </section>
          </div>
        ) : null}
      </div>

      {creating ? <ProjectDialog onClose={() => setCreating(false)} onSaved={(saved) => navigate(`/projects/${saved.project.id}`)} /> : null}
    </>
  );
}

const DUE_SOONEST_COUNT = 3;

/**
 * The open tasks due soonest, drawn with the board's own card. Opening and the Move menu
 * do what they do on the board. They are ordered by due date, not by place in a column,
 * so the menu offers no "Up one" or "Down one", and there is no column to drag them to.
 */
function DueSoonest() {
  const route = useRoute();
  const act = useAct();
  // The same read as the workspace board, so both show the same tasks.
  const tasks = useLoad(['tasks', 'all'], (c) => c.listTasks({}));
  const projects = useLoad(['projects', 'active'], (c) => c.listProjects());
  const projectNames = useMemo(() => new Map((projects.data ?? []).map(({ project }) => [project.id, project.name])), [projects.data]);

  const soonest = useMemo(
    () =>
      (tasks.data ?? [])
        .filter((task): task is Task & { dueDate: string } => task.status !== 'done' && task.dueDate !== null)
        // A stable sort: tasks due the same day keep their board order.
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, DUE_SOONEST_COUNT),
    [tasks.data],
  );

  function move(task: Task, choice: MoveChoice) {
    if (choice === 'up' || choice === 'down' || choice === task.status) return;
    void act.run((c) => c.moveTask(task.id, { status: choice }));
  }

  if (tasks.isPending) return <Loading what="tasks" />;
  if (tasks.error) return <ErrorNote error={tasks.error} />;

  return (
    <>
      <ErrorNote error={act.error} />
      {soonest.length === 0 ? <div className="empty">No open task has a due date.</div> : null}
      <ul className="due-cards">
        {soonest.map((task) => (
          <li key={task.id} className="card card-still">
            <TaskCardFace task={task} projectName={projectNames.get(task.projectId) ?? null} onOpen={() => setQuery(route, { task: task.id })} onMove={(choice) => move(task, choice)} />
          </li>
        ))}
      </ul>
    </>
  );
}
