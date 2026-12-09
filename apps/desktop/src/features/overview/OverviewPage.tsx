// The Overview answers, in one screen: what exists, what needs me, what are the agents
// doing, what happened, and what is it worth. Every list says how it was produced.

import { useState } from 'react';
import { useLoad } from '../../app/client';
import { href, hrefWithQuery, navigate, useRoute } from '../../app/router';
import { ErrorNote, Loading, ReasonBadges, SessionBadge } from '../../ui/components';
import { plural } from '../../ui/format';
import { ActivityRows } from '../activity/ActivityPage';
import { lastReported } from '../agents/AgentsPanel';
import { NotificationRows } from '../inbox/InboxPage';
import { ProjectDialog } from '../projects/ProjectForm';
import { FirstProject, ProjectTable } from '../projects/ProjectsPage';
import { ValueFigures } from '../value/ValuePanel';

export function OverviewPage() {
  const route = useRoute();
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

            <section className="widget" aria-labelledby="w-priorities">
              <div className="widget-header">
                <h2 className="widget-title" id="w-priorities">
                  Priorities
                </h2>
                <a className="link" href={href('/tasks')}>
                  Board
                </a>
              </div>
              <div className="widget-body">
                {data.priorities.length === 0 ? <div className="empty">Nothing is in review, blocked, overdue, urgent or due within a week.</div> : null}
                <ul className="rows">
                  {data.priorities.map((item) => (
                    <li key={item.task.id}>
                      <a className="row" href={hrefWithQuery(route, { task: item.task.id })}>
                        <span className="task-id">{item.task.displayId}</span>
                        <div className="row-main">
                          <div className="row-title wrap">{item.task.title}</div>
                          <div className="row-sub">
                            {item.projectName}
                            {item.task.isBlocked && item.task.blockedReason ? ` · ${item.task.blockedReason}` : ''}
                            {item.task.status === 'in_review' ? ` · submitted by ${item.task.assignee?.kind === 'agent' ? item.task.assignee.agentName : 'you'}` : ''}
                          </div>
                        </div>
                        <div className="row-meta">
                          <ReasonBadges reasons={item.reasons} />
                        </div>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="widget-note">Ranked by fixed rules: review, blocked, overdue, urgent, due within 7 days, high priority.</div>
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

            <section className="widget" aria-labelledby="w-activity">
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
