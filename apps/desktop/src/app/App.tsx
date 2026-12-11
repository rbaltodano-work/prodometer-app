import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Activity, FolderKanban, Inbox, LayoutDashboard, ListChecks, Plus, Search, Settings, type LucideIcon } from 'lucide-react';
import { ActivityPage } from '../features/activity/ActivityPage';
import { CaptureDialog } from '../features/communications/Communications';
import { InboxPage } from '../features/inbox/InboxPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { ProjectDialog } from '../features/projects/ProjectForm';
import { ProjectPage } from '../features/projects/ProjectPage';
import { ProjectsPage } from '../features/projects/ProjectsPage';
import { SearchDialog } from '../features/search/SearchDialog';
import { ShortcutsDialog } from '../features/search/Shortcuts';
import { SettingsPage } from '../features/settings/SettingsPage';
import { TaskDialog } from '../features/tasks/TaskDialog';
import { NewTaskDialog, startStatusOf } from '../features/tasks/TaskForm';
import { TasksPage } from '../features/tasks/TasksPage';
import { EmptyPage } from '../ui/components';
import { useLoad } from './client';
import { href, hrefWithQuery, navigate, parseRoute, setQuery, useRoute, type Route } from './router';
import { createShortcutReader, isTyping, keyLabel, type ShortcutAction } from './shortcuts';
import { Logo } from '../ui/Logo';
import { useFold } from '../ui/useFold';
import { Ticker } from '../ui/Ticker';
import { StatusDots, projectStatusDots } from '../ui/StatusDots';
import { ReorderList, type ReorderHandle } from '../ui/ReorderList';
import { arrange, useSidebarOrder } from './sidebarOrder';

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
  const projects = useLoad(['projects', 'sidebar'], (c) => c.listProjects());
  const inbox = useLoad(['notifications', 'open'], (c) => c.listNotifications());
  const workspaces = useLoad(['workspaces'], (c) => c.listWorkspaces());
  const [order, saveOrder] = useSidebarOrder(workspaces.data?.activeId);
  const projectsFold = useFold<HTMLUListElement>();
  const [overlay, setOverlay] = useState<'search' | 'help' | null>(null);
  useShortcuts((action) => {
    if (action.kind === 'search' || action.kind === 'help') setOverlay(action.kind);
    else if (action.kind === 'go') navigate(action.path);
    else setQuery(parseRoute(window.location.hash), { new: action.what });
  });

  const openCount = inbox.data?.length ?? 0;
  const current = route.segments[0] ?? '';
  const onProjectPage = route.segments[0] === 'projects' ? route.segments[1] : undefined;

  const taskId = route.query.get('task');
  const creating = route.query.get('new');

  const link = (item: (typeof NAV)[number], handle?: ReorderHandle) => (
    <a key={item.path} className="nav-item" href={href(item.path)} aria-current={current === item.segment && !onProjectPage ? 'page' : undefined} {...handle}>
      <item.icon className="nav-icon" aria-hidden="true" />
      {item.label}
      {item.segment === 'inbox' && openCount > 0 ? (
        <span className="count count-attention" aria-label={`${openCount} open ${openCount === 1 ? 'item' : 'items'}`}>
          <Ticker value={openCount} />
        </span>
      ) : null}
    </a>
  );
  // Projects opens its list first and goes to the Projects page once the list is open; on
  // that page, it folds the list away. Shift-click always goes to the page.
  const onProjectsPage = current === 'projects' && !onProjectPage;
  const pressProjects = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.shiftKey || (projectsFold.open && !onProjectsPage)) navigate('/projects');
    else projectsFold.toggle();
  };
  // Settings sits apart at the bottom of the sidebar; the compact bar shows every link. The
  // other pages and the projects are in the order the person put them in (sidebarOrder.ts).
  const settingsItem = NAV.find((item) => item.segment === 'settings');
  const mainItems = arrange(
    NAV.filter((item) => item !== settingsItem),
    order.pages,
    (item) => item.segment,
  );
  const sidebarProjects = projects.data ? arrange(projects.data, order.projects, (summary) => summary.project.id) : null;
  // The projects hang under the Projects item, joined to its icon by branch lines. When the
  // list folds away (see pressProjects) its rows leave one by one and the lines draw back
  // into the icon (ui/useFold.ts); the plus beside it, shown on hover, starts a new one. Each
  // row carries its place (--i) and the list its length (--n), which the motion is timed from.
  const projectList = sidebarProjects ? (
    <ReorderList
      ref={projectsFold.ref}
      // A class, not only data-motion, so layout motion (ui/layoutMotion.ts) sees the list
      // leave the flow as closing starts and slides the items below up at once.
      className={projectsFold.motion === 'closing' ? 'nav nav-sub nav-sub-leaving' : 'nav nav-sub'}
      id="nav-projects"
      aria-label="Projects"
      data-motion={projectsFold.motion ?? undefined}
      style={{ '--n': Math.max(sidebarProjects.length, 1) } as CSSProperties}
      items={sidebarProjects}
      idOf={(summary) => summary.project.id}
      nameOf={(summary) => summary.project.name}
      onReorder={(ids) => saveOrder({ ...order, projects: ids })}
      itemProps={(_, index) => ({ style: { '--i': index } as CSSProperties })}
      renderItem={(summary, handle) => (
        <a className="nav-item" href={href(`/projects/${summary.project.id}`)} aria-current={onProjectPage === summary.project.id ? 'page' : undefined} {...handle}>
          <span className="row-title" style={{ fontWeight: 'inherit' }}>
            {summary.project.name}
          </span>
          <StatusDots dots={projectStatusDots(summary)} />
        </a>
      )}
      renderOverlay={(summary) => (
        <span className="nav-item nav-overlay">
          <span className="row-title">{summary.project.name}</span>
          <StatusDots dots={projectStatusDots(summary)} />
        </span>
      )}
      after={
        sidebarProjects.length === 0 ? (
          <li style={{ '--i': 0 } as CSSProperties}>
            <span className="nav-item faint">None yet</span>
          </li>
        ) : null
      }
    />
  ) : null;

  return (
    <div className="shell">
      <div className="app">
        <nav className="sidebar" aria-label="Primary">
          <div className="brand">
            <Logo className="brand-mark" />
            <span className="brand-name">Prodometer</span>
          </div>

          <button type="button" className="search-button" onClick={() => setOverlay('search')}>
            <Search className="nav-icon" aria-hidden="true" />
            <span className="search-button-label">Search</span>
            <kbd className="kbd" aria-hidden="true">
              {keyLabel('Mod')} K
            </kbd>
          </button>

          <ReorderList
            className="nav"
            items={mainItems}
            idOf={(item) => item.segment}
            nameOf={(item) => item.label}
            onReorder={(pages) => saveOrder({ ...order, pages })}
            itemProps={(item) => (item.segment === 'projects' ? { className: 'nav-group' } : {})}
            renderItem={(item, handle) =>
              item.segment === 'projects' ? (
                <>
                  <div className="nav-parent">
                    <button
                      type="button"
                      className="nav-item"
                      aria-expanded={projectsFold.open}
                      aria-controls="nav-projects"
                      aria-current={onProjectsPage ? 'page' : undefined}
                      onClick={pressProjects}
                      {...handle}
                    >
                      <item.icon className="nav-icon" aria-hidden="true" />
                      {item.label}
                    </button>
                    <button type="button" className="nav-add" aria-label="New project" title="New project" onClick={() => setQuery(route, { new: 'project' })}>
                      <Plus aria-hidden="true" />
                    </button>
                  </div>
                  {projectsFold.shown ? projectList : null}
                </>
              ) : (
                link(item, handle)
              )
            }
            renderOverlay={(item) => (
              <span className="nav-item nav-overlay">
                <item.icon className="nav-icon" aria-hidden="true" />
                {item.label}
              </span>
            )}
          />

          {settingsItem ? (
            <ul className="nav sidebar-foot">
              <li>{link(settingsItem)}</li>
            </ul>
          ) : null}
        </nav>

        <main className="main">
          <nav className="topnav" aria-label="Primary, compact">
            {[...mainItems, ...(settingsItem ? [settingsItem] : [])].map((item) => link(item))}
            <button type="button" className="nav-item" onClick={() => setOverlay('search')}>
              <Search className="nav-icon" aria-hidden="true" />
              Search
            </button>
          </nav>
          {page(route)}
        </main>
      </div>

      {taskId ? <TaskDialog key={taskId} taskId={taskId} onClose={() => setQuery(route, { task: null })} /> : null}
      {creating === 'task' ? (
        <NewTaskDialog
          projectId={route.query.get('project') ?? onProjectPage ?? undefined}
          status={startStatusOf(route.query.get('status'))}
          onClose={() => setQuery(route, { new: null, project: null, status: null })}
          onCreated={(task) => (window.location.hash = hrefWithQuery(route, { new: null, project: null, status: null, task: task.id }))}
        />
      ) : null}
      {creating === 'project' ? (
        <ProjectDialog onClose={() => setQuery(route, { new: null })} onSaved={(saved) => navigate(`/projects/${saved.project.id}`)} />
      ) : null}
      {creating === 'request' ? <CaptureDialog projectId={onProjectPage} onClose={() => setQuery(route, { new: null })} /> : null}
      {overlay === 'search' ? <SearchDialog route={route} onClose={() => setOverlay(null)} /> : null}
      {overlay === 'help' ? <ShortcutsDialog onClose={() => setOverlay(null)} /> : null}
    </div>
  );
}

/** Listens for the window's keyboard shortcuts (app/shortcuts.ts) and hands each one to `onAction`. */
function useShortcuts(onAction: (action: ShortcutAction) => void) {
  const latest = useRef(onAction);
  useEffect(() => {
    latest.current = onAction;
  });
  useEffect(() => {
    const read = createShortcutReader();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const action = read({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        typing: isTyping(event.target),
        dialogOpen: document.querySelector('dialog[open]') !== null,
      });
      if (!action) return;
      event.preventDefault();
      latest.current(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
