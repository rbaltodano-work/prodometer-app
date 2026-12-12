// The timeline: who did what, and when. Entries are written by the backend as things
// happen and are never edited.

import { useState } from 'react';
import { useLoad } from '../../app/client';
import type { ActivityEvent, ActivityFilter, ActorKind, Id } from '../../domain/types';
import { ErrorNote, Loading } from '../../ui/components';
import { SOURCE_LABEL, formatDateTime, timeAgo } from '../../ui/format';
import { Select } from '../../ui/Select';
import type { LucideIcon } from 'lucide-react';
import { ACTOR_ICON, ALL_ICON, COMMIT_ICON, CONTEXT_ICON, GITHUB_ICON, PROJECT_ICON, REQUEST_ICON, TASK_ICON, VALUE_ICON } from '../../ui/icons';
import { DateRangePicker } from '../../ui/DatePicker';
import { ProjectColorProvider } from '../../ui/ProjectColor';

const PAGE = 50;

const KINDS: Array<{ prefix: string; label: string; icon: LucideIcon }> = [
  { prefix: 'task.', label: 'Tasks', icon: TASK_ICON },
  { prefix: 'project.', label: 'Projects', icon: PROJECT_ICON },
  { prefix: 'context.', label: 'Context', icon: CONTEXT_ICON },
  { prefix: 'agent.', label: 'Agents', icon: ACTOR_ICON.agent },
  { prefix: 'git.', label: 'Git', icon: COMMIT_ICON },
  { prefix: 'github.', label: 'GitHub', icon: GITHUB_ICON },
  { prefix: 'value.', label: 'Business value', icon: VALUE_ICON },
  { prefix: 'communication.', label: 'Requests', icon: REQUEST_ICON },
];

export function who(event: Pick<ActivityEvent, 'source' | 'actorLabel'>): string {
  if (event.source === 'human') return 'You';
  return event.actorLabel || SOURCE_LABEL[event.source];
}

export function ActivityRows({ events }: { events: ActivityEvent[] }) {
  return (
    <ul className="rows">
      {events.map((event) => (
        <li className="row" key={event.id}>
          <div className="row-main">
            <div className="row-title wrap">{event.description}</div>
            <div className="row-sub">
              {who(event)} · <span title={formatDateTime(event.occurredAt)}>{timeAgo(event.occurredAt)}</span>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ActivityList({ projectId }: { projectId?: Id }) {
  const projects = useLoad(['projects', 'all'], (c) => c.listProjects({ includeArchived: true }));
  const [project, setProject] = useState<Id | ''>('');
  const [source, setSource] = useState<ActorKind | ''>('');
  const [prefix, setPrefix] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const filter: ActivityFilter = {};
  const scoped = projectId ?? project;
  if (scoped) filter.projectId = scoped;
  if (source) filter.source = source;
  if (prefix) filter.eventTypePrefix = prefix;
  if (from) filter.from = from;
  if (to) filter.to = to;

  const page = useLoad(['activity', filter, limit], (c) => c.listActivity(filter, null, limit));
  const reset = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setLimit(PAGE);
  };

  return (
    <ProjectColorProvider color={projects.data?.find(({ project: p }) => p.id === scoped)?.project.color}>
      <div>
        <div className="toolbar" role="search" aria-label="Filter activity">
          {projectId ? null : (
            <Select
              aria-label="Project"
              value={project}
              options={[{ value: '', label: 'All projects', icon: ALL_ICON }, ...(projects.data ?? []).map(({ project: p }) => ({ value: p.id, label: p.name, icon: PROJECT_ICON }))]}
              onChange={reset(setProject)}
            />
          )}
          <Select<ActorKind | ''>
            aria-label="Who"
            value={source}
            options={[
              { value: '', label: 'Anyone', icon: ALL_ICON },
              { value: 'human', label: 'You', icon: ACTOR_ICON.human },
              { value: 'agent', label: 'Agents', icon: ACTOR_ICON.agent },
              { value: 'integration', label: 'Integrations', icon: ACTOR_ICON.integration },
              { value: 'system', label: 'Prodometer', icon: ACTOR_ICON.system },
            ]}
            onChange={reset(setSource)}
          />
          <Select
            aria-label="Kind of event"
            value={prefix}
            options={[{ value: '', label: 'Every kind', icon: ALL_ICON }, ...KINDS.map((kind) => ({ value: kind.prefix, label: kind.label, icon: kind.icon }))]}
            onChange={reset(setPrefix)}
          />
          <DateRangePicker
            aria-label="Dates"
            placeholder="Any dates"
            openEnded
            start={from}
            end={to}
            onChange={(range) => {
              setFrom(range.start);
              setTo(range.end);
              setLimit(PAGE);
            }}
          />
        </div>

        <ErrorNote error={page.error} />
        {page.isPending ? <Loading what="activity" /> : null}
        {page.data?.items.length === 0 ? <div className="empty">Nothing matches.</div> : null}
        <div className="section">
          <div className="section-body flush" style={{ paddingTop: 'var(--space-2)' }}>
            <ActivityRows events={page.data?.items ?? []} />
          </div>
        </div>
        {page.data?.nextCursor ? (
          <div style={{ paddingTop: 'var(--space-3)' }}>
            <button className="button" type="button" onClick={() => setLimit(limit + PAGE)}>
              Show earlier
            </button>
          </div>
        ) : null}
      </div>
    </ProjectColorProvider>
  );
}

export function ActivityPage() {
  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Activity</h1>
        <span className="page-summary">A record of what you, agents and integrations did. Entries are never edited.</span>
      </header>
      <div className="page-body">
        <ActivityList />
      </div>
    </>
  );
}
