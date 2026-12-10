import type { ReactNode } from 'react';
import { Activity, FolderKanban, Inbox, LayoutDashboard, ListChecks, Settings, type LucideIcon } from 'lucide-react';
import { ActivityPage } from '../features/activity/ActivityPage';
import { CaptureDialog } from '../features/communications/Communications';
import { InboxPage } from '../features/inbox/InboxPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { ProjectPage } from '../features/projects/ProjectPage';
import { ProjectsPage } from '../features/projects/ProjectsPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { TaskDialog } from '../features/tasks/TaskDialog';
import { NewTaskDialog } from '../features/tasks/TaskForm';
import { TasksPage } from '../features/tasks/TasksPage';
import { EmptyPage } from '../ui/components';
import { useAct, useLoad } from './client';
import { href, hrefWithQuery, navigate, setQuery, useRoute, type Route } from './router';
import { Select } from '../ui/Select';
import { WORKSPACE_ICON } from '../ui/icons';

const NAV: Array<{ label: string; path: string; segment: string; icon: LucideIcon }> = [
  { label: 'Overview', path: '/', segment: '', icon: LayoutDashboard },
  { label: 'Projects', path: '/projects', segment: 'projects', icon: FolderKanban },
  { label: 'Tasks', path: '/tasks', segment: 'tasks', icon: ListChecks },
  { label: 'Activity', path: '/activity', segment: 'activity', icon: Activity },
  { label: 'Inbox', path: '/inbox', segment: 'inbox', icon: Inbox },
  { label: 'Settings', path: '/settings', segment: 'settings', icon: Settings },
];

function page(route: Route): ReactNode {
  const [first, second, third] = route.segments;
  switch (first) {
    case undefined:
      return <OverviewPage />;
    case 'projects':
      return second ? <ProjectPage key={second} projectId={second} tab={third ?? 'overview'} /> : <ProjectsPage />;
    case 'tasks':
      return <TasksPage />;
    case 'activity':
      return <ActivityPage />;
    case 'inbox':
      return <InboxPage />;
    case 'settings':
      return <SettingsPage />;
    default:
      return (
        <div className="page-body">
          <EmptyPage title="There is no page at this address">
            <a className="button" href={href('/')}>
              Go to Overview
            </a>
          </EmptyPage>
        </div>
      );
  }
}

export function App() {
  const route = useRoute();
  const act = useAct();
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const workspaces = useLoad(['workspaces'], (c) => c.listWorkspaces());
  const projects = useLoad(['projects', 'sidebar'], (c) => c.listProjects());
  const inbox = useLoad(['notifications', 'open'], (c) => c.listNotifications());

  const active = workspaces.data?.workspaces.find((w) => w.id === workspaces.data?.activeId);
  const openCount = inbox.data?.length ?? 0;
  const current = route.segments[0] ?? '';
  const onProjectPage = route.segments[0] === 'projects' ? route.segments[1] : undefined;

  const taskId = route.query.get('task');
  const creating = route.query.get('new');

  const navLinks = NAV.map((item) => (
    <a key={item.path} className="nav-item" href={href(item.path)} aria-current={current === item.segment && !onProjectPage ? 'page' : undefined}>
      <item.icon className="nav-icon" aria-hidden="true" />
      {item.label}
      {item.segment === 'inbox' && openCount > 0 ? (
        <span className="count count-attention" aria-label={`${openCount} open ${openCount === 1 ? 'item' : 'items'}`}>
          {openCount}
        </span>
      ) : null}
    </a>
  ));

  return (
    <div className="shell">
      {capabilities.data?.backend === 'browser-preview' ? (
        <div className="banner" role="note">
          Browser preview. Everything you enter is kept in this browser only. Git, GitHub, repository files and the agent connection need the desktop app.
        </div>
      ) : null}

      <div className="app">
        <nav className="sidebar" aria-label="Primary">
          <div className="workspace-row">
            <span className="workspace-mark" aria-hidden="true">
              {(active?.name ?? '?').slice(0, 1).toUpperCase()}
            </span>
            <Select
              aria-label="Workspace"
              value={workspaces.data?.activeId ?? ''}
              options={(workspaces.data?.workspaces ?? []).filter((w) => w.archivedAt === null).map((w) => ({ value: w.id, label: w.name, icon: WORKSPACE_ICON }))}
              onChange={(id) => void act.run((c) => c.switchWorkspace(id), () => navigate('/'))}
            />
          </div>

          <ul className="nav">
            {navLinks.map((link) => (
              <li key={link.key}>{link}</li>
            ))}
          </ul>

          <div>
            <div className="nav-heading">Projects</div>
            <ul className="nav">
              {(projects.data ?? []).map(({ project }) => (
                <li key={project.id}>
                  <a className="nav-item" href={href(`/projects/${project.id}`)} aria-current={onProjectPage === project.id ? 'page' : undefined}>
                    <span className="row-title" style={{ fontWeight: 'inherit' }}>
                      {project.name}
                    </span>
                  </a>
                </li>
              ))}
              {projects.data?.length === 0 ? <li className="nav-item faint">None yet</li> : null}
            </ul>
          </div>

          <div className="sidebar-foot">{capabilities.data?.mcp ? 'Agent connection: listening on 127.0.0.1' : 'Agent connection: not available in the browser preview'}</div>
        </nav>

        <main className="main">
          <nav className="topnav" aria-label="Primary, compact">
            {navLinks}
          </nav>
          {page(route)}
        </main>
      </div>

      {taskId ? <TaskDialog key={taskId} taskId={taskId} onClose={() => setQuery(route, { task: null })} /> : null}
      {creating === 'task' ? (
        <NewTaskDialog
          projectId={route.query.get('project') ?? onProjectPage ?? undefined}
          onClose={() => setQuery(route, { new: null, project: null })}
          onCreated={(task) => (window.location.hash = hrefWithQuery(route, { new: null, project: null, task: task.id }))}
        />
      ) : null}
      {creating === 'request' ? <CaptureDialog projectId={onProjectPage} onClose={() => setQuery(route, { new: null })} /> : null}
    </div>
  );
}
