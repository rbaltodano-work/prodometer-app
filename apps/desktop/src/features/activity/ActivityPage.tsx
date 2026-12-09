// The timeline: who did what, and when. Entries are written by the backend as things
// happen and are never edited.

import { useState } from 'react';
import { useLoad } from '../../app/client';
import type { ActivityEvent, ActivityFilter, ActorKind, Id } from '../../domain/types';
import { ErrorNote, Loading } from '../../ui/components';
import { SOURCE_LABEL, formatDateTime, timeAgo } from '../../ui/format';

const PAGE = 50;

const KINDS: Array<{ prefix: string; label: string }> = [
  { prefix: 'task.', label: 'Tasks' },
  { prefix: 'project.', label: 'Projects' },
  { prefix: 'context.', label: 'Context' },
  { prefix: 'agent.', label: 'Agents' },
  { prefix: 'git.', label: 'Git' },
  { prefix: 'github.', label: 'GitHub' },
  { prefix: 'value.', label: 'Business value' },
  { prefix: 'communication.', label: 'Requests' },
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
    <div>
      <div className="toolbar" role="search" aria-label="Filter activity">
        {projectId ? null : (
          <select className="select" aria-label="Project" value={project} onChange={(e) => reset(setProject)(e.target.value)}>
            <option value="">All projects</option>
            {(projects.data ?? []).map(({ project: p }) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <select className="select" aria-label="Who" value={source} onChange={(e) => reset(setSource)(e.target.value as ActorKind | '')}>
          <option value="">Anyone</option>
          <option value="human">You</option>
          <option value="agent">Agents</option>
          <option value="integration">Integrations</option>
          <option value="system">Houston</option>
        </select>
        <select className="select" aria-label="Kind of event" value={prefix} onChange={(e) => reset(setPrefix)(e.target.value)}>
          <option value="">Every kind</option>
          {KINDS.map((kind) => (
            <option key={kind.prefix} value={kind.prefix}>
              {kind.label}
            </option>
          ))}
        </select>
        <input className="input" type="date" aria-label="From date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} />
        <input className="input" type="date" aria-label="To date" value={to} onChange={(e) => reset(setTo)(e.target.value)} />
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
