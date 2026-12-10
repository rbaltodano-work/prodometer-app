// The Overview answers, in one screen: what exists, what needs me, what are the agents
// doing, what happened, and what is it worth. Every list says how it was produced.
//
// Its sections can be reordered, resized and hidden (Customise). The layout is a display
// preference kept per workspace in app/overviewLayout.ts; reordering is done with buttons,
// so it needs no dragging and works the same from the keyboard.

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Columns2, Eye, EyeOff, RectangleHorizontal, SlidersHorizontal } from 'lucide-react';
import { useLoad } from '../../app/client';
import { DEFAULT_LAYOUT, canMove, moveWidget, sameLayout, setWidget, useOverviewLayout, type OverviewWidgetId, type WidgetPlacement, type WidgetSize } from '../../app/overviewLayout';
import { href, navigate, setQuery, useRoute } from '../../app/router';
import type { Overview, Task } from '../../domain/types';
import { ErrorNote, Loading, SessionBadge } from '../../ui/components';
import { Ticker } from '../../ui/Ticker';
import { ActivityRows } from '../activity/ActivityPage';
import { lastReported } from '../agents/AgentsPanel';
import { NotificationRows } from '../inbox/InboxPage';
import { ProjectDialog } from '../projects/ProjectForm';
import { TaskCardFace } from '../tasks/TaskCard';
import { FirstProject, ProjectCards } from '../projects/ProjectsPage';
import { Greeting } from './Greeting';
import { ValueFigures } from '../value/ValuePanel';

export function OverviewPage() {
  const overview = useLoad(['overview'], (c) => c.getOverview());
  const workspaces = useLoad(['workspaces'], (c) => c.listWorkspaces());
  const [layout, saveLayout] = useOverviewLayout(workspaces.data?.activeId);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const data = overview.data;
  const shown = layout.filter((item) => !item.hidden);
  const hidden = layout.filter((item) => item.hidden);

  return (
    <>
      <header className="page-header">
        {/* The greeting is the top of the page; the page's name stays for screen readers. */}
        <h1 className="visually-hidden">Overview</h1>
        <Greeting />
        <div className="actions">
          {editing ? (
            <>
              <button className="button button-quiet" type="button" disabled={sameLayout(layout, DEFAULT_LAYOUT)} onClick={() => saveLayout(DEFAULT_LAYOUT)}>
                Reset to default
              </button>
              <button className="button button-primary" type="button" onClick={() => setEditing(false)}>
                Done
              </button>
            </>
          ) : (
            <>
              {data && data.projects.length > 0 ? (
                <button className="button button-quiet" type="button" onClick={() => setEditing(true)}>
                  <SlidersHorizontal className="button-icon" aria-hidden="true" />
                  Customise
                </button>
              ) : null}
              <a className="button button-quiet" href={href('/', { new: 'request' })}>
                Capture request
              </a>
              <a className="button button-primary" href={href('/', { new: 'task' })}>
                New task
              </a>
            </>
          )}
        </div>
      </header>

      <div className="page-body">
        <ErrorNote error={overview.error} />
        {overview.isPending ? <Loading what="overview" /> : null}
        {data && data.projects.length === 0 ? <FirstProject onCreate={() => setCreating(true)} /> : null}

        {data && data.projects.length > 0 && editing ? (
          <div className="widget-tray" role="group" aria-label="Hidden sections">
            <span className="widget-tray-label">{hidden.length === 0 ? 'Every section is shown. Use the buttons on a section to move it, change its width or hide it.' : 'Hidden:'}</span>
            {hidden.map((item) => (
              <button key={item.id} className="button button-small" type="button" onClick={() => saveLayout(setWidget(layout, item.id, { hidden: false }))}>
                <Eye className="button-icon" aria-hidden="true" />
                Show {WIDGET_TITLE[item.id]}
              </button>
            ))}
          </div>
        ) : null}

        {data && data.projects.length > 0 && shown.length === 0 && !editing ? (
          <div className="empty">
            Every section of the Overview is hidden.{' '}
            <button className="button button-small" type="button" onClick={() => setEditing(true)}>
              Customise
            </button>
          </div>
        ) : null}

        {data && data.projects.length > 0 ? (
          <div className="widget-grid">
            {shown.map((item) => (
              <Widget
                key={item.id}
                placement={item}
                editing={editing}
                tools={
                  <WidgetTools
                    title={WIDGET_TITLE[item.id]}
                    size={item.size}
                    canMoveUp={canMove(layout, item.id, -1)}
                    canMoveDown={canMove(layout, item.id, 1)}
                    onMove={(by) => saveLayout(moveWidget(layout, item.id, by))}
                    onResize={(size) => saveLayout(setWidget(layout, item.id, { size }))}
                    onHide={() => saveLayout(setWidget(layout, item.id, { hidden: true }))}
                  />
                }
                data={data}
              />
            ))}
          </div>
        ) : null}
      </div>

      {creating ? <ProjectDialog onClose={() => setCreating(false)} onSaved={(saved) => navigate(`/projects/${saved.project.id}`)} /> : null}
    </>
  );
}

const WIDGET_TITLE: Record<OverviewWidgetId, string> = {
  projects: 'Projects',
  due: 'Due soonest',
  inbox: 'Needs you',
  agents: 'Agents',
  activity: 'Recent activity',
  value: 'Business value',
};

/** One section of the Overview. While customising, its own links give way to the layout buttons. */
function Widget({ placement, editing, tools, data }: { placement: WidgetPlacement; editing: boolean; tools: ReactNode; data: Overview }) {
  const id = placement.id;
  const titleId = `w-${id}`;
  const className = ['widget', placement.size === 'full' ? 'widget-wide' : '', editing ? 'widget-editing' : ''].filter(Boolean).join(' ');
  const header = (extra: ReactNode) => (
    <div className="widget-header">
      <h2 className="widget-title" id={titleId}>
        {WIDGET_TITLE[id]}
      </h2>
      {editing ? tools : extra}
    </div>
  );

  switch (id) {
    case 'projects':
      // Just the cards: no box and no visible heading. The heading stays for screen readers,
      // and the row with the layout buttons appears only while customising.
      return (
        <section className={`${className} widget-bare`} aria-labelledby={titleId}>
          {editing ? (
            header(null)
          ) : (
            <h2 className="visually-hidden" id={titleId}>
              {WIDGET_TITLE[id]}
            </h2>
          )}
          <div className="widget-body">
            <ProjectCards projects={data.projects} />
          </div>
        </section>
      );
    case 'due':
      return (
        <section className={className} aria-labelledby={titleId}>
          {header(
            <a className="link" href={href('/tasks')}>
              Board
            </a>,
          )}
          <div className="widget-body">
            <DueSoonest />
          </div>
          <div className="widget-note">The three open tasks with the earliest due dates, overdue first. Tasks without a due date are not shown.</div>
        </section>
      );
    case 'inbox':
      return (
        <section className={className} aria-labelledby={titleId}>
          {header(
            <>
              {data.openNotificationCount > 0 ? <span className="count count-attention"><Ticker value={data.openNotificationCount} /></span> : null}
              <a className="link" href={href('/inbox')}>
                Inbox
              </a>
            </>,
          )}
          <div className="widget-body">
            {data.notifications.length === 0 ? <div className="empty">Nothing is waiting on you.</div> : null}
            <NotificationRows items={data.notifications} compact />
          </div>
          {data.openNotificationCount > data.notifications.length ? <div className="widget-note">Showing <Ticker value={data.notifications.length} /> of <Ticker value={data.openNotificationCount} />. The rest are in the Inbox.</div> : null}
        </section>
      );
    case 'agents':
      return (
        <section className={className} aria-labelledby={titleId}>
          {header(null)}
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
          <div className="widget-note">Status is what each agent reported. Prodometer does not observe agents directly.</div>
        </section>
      );
    case 'activity':
      return (
        <section className={className} aria-labelledby={titleId}>
          {header(
            <a className="link" href={href('/activity')}>
              Timeline
            </a>,
          )}
          <div className="widget-body">
            {data.recentActivity.length === 0 ? <div className="empty">Nothing has happened yet.</div> : null}
            <ActivityRows events={data.recentActivity} />
          </div>
        </section>
      );
    case 'value':
      return (
        <section className={className} aria-labelledby={titleId}>
          {header(<span className="faint">{data.value.horizon.start.slice(0, 4)}, all projects</span>)}
          <ValueFigures summary={data.value} />
          <div className="widget-note">Projected and verified amounts are never added together. A vendor quote is a comparison, not a saving.</div>
        </section>
      );
  }
}

/** The buttons on a section while the Overview is being customised. Each says which section it acts on. */
function WidgetTools({
  title,
  size,
  canMoveUp,
  canMoveDown,
  onMove,
  onResize,
  onHide,
}: {
  title: string;
  size: WidgetSize;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (by: -1 | 1) => void;
  onResize: (size: WidgetSize) => void;
  onHide: () => void;
}) {
  const wide = size === 'full';
  const SizeIcon = wide ? Columns2 : RectangleHorizontal;
  return (
    <div className="widget-tools" role="group" aria-label={`Layout of ${title}`}>
      <button className="icon-button icon-button-small" type="button" aria-label={`Move ${title} earlier`} title="Move earlier" disabled={!canMoveUp} onClick={() => onMove(-1)}>
        <ArrowUp aria-hidden="true" />
      </button>
      <button className="icon-button icon-button-small" type="button" aria-label={`Move ${title} later`} title="Move later" disabled={!canMoveDown} onClick={() => onMove(1)}>
        <ArrowDown aria-hidden="true" />
      </button>
      <button
        className="icon-button icon-button-small"
        type="button"
        aria-label={wide ? `Make ${title} half width` : `Make ${title} full width`}
        title={wide ? 'Half width' : 'Full width'}
        onClick={() => onResize(wide ? 'half' : 'full')}
      >
        <SizeIcon aria-hidden="true" />
      </button>
      <button className="icon-button icon-button-small" type="button" aria-label={`Hide ${title}`} title="Hide" onClick={onHide}>
        <EyeOff aria-hidden="true" />
      </button>
    </div>
  );
}

const DUE_SOONEST_COUNT = 3;

/**
 * The open tasks due soonest, drawn with the board's own card. Opening one does what it
 * does on the board. They are ordered by due date, not by place in a column, so there is
 * no column to drag them to.
 */
function DueSoonest() {
  const route = useRoute();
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

  if (tasks.isPending) return <Loading what="tasks" />;
  if (tasks.error) return <ErrorNote error={tasks.error} />;

  return (
    <>
      {soonest.length === 0 ? <div className="empty">No open task has a due date.</div> : null}
      <ul className="due-cards">
        {soonest.map((task) => (
          <li key={task.id} className="card card-still">
            <TaskCardFace task={task} projectName={projectNames.get(task.projectId) ?? null} onOpen={() => setQuery(route, { task: task.id })} />
          </li>
        ))}
      </ul>
    </>
  );
}
