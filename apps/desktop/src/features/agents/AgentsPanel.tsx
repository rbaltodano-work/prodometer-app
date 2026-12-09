// Agent sessions for one project.
//
// What is shown is what each agent reported, with when it last did so. A session that
// has gone quiet is shown as stale, never as working: Houston does not watch agents and
// will not claim to know what one is doing.

import { useAct, useLoad } from '../../app/client';
import { hrefWithQuery, useRoute } from '../../app/router';
import type { AgentSession, Id } from '../../domain/types';
import { ErrorNote, Loading, Section, SessionBadge } from '../../ui/components';
import { timeAgo } from '../../ui/format';

export function lastReported(session: Pick<AgentSession, 'state' | 'lastSeenAt' | 'endedAt'>): string {
  if (session.state === 'ended' && session.endedAt) return `ended ${timeAgo(session.endedAt)}`;
  return `last reported ${timeAgo(session.lastSeenAt)}`;
}

export function AgentsPanel({ projectId }: { projectId: Id }) {
  const route = useRoute();
  const act = useAct();
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const sessions = useLoad(['sessions', projectId], (c) => c.listAgentSessions(projectId));
  const overlaps = useLoad(['overlaps', projectId], (c) => c.listScopeOverlaps(projectId));

  if (sessions.isPending) return <Loading what="agent sessions" />;
  const names = new Map((sessions.data ?? []).map((s) => [s.id, s.agentName]));
  const open = (sessions.data ?? []).filter((s) => s.state !== 'ended');
  const ended = (sessions.data ?? []).filter((s) => s.state === 'ended');

  return (
    <div className="stack">
      <ErrorNote error={sessions.error ?? act.error} />

      {capabilities.data && !capabilities.data.mcp ? (
        <div className="note">
          Agents connect to the desktop app. Nothing can connect to the browser preview, so any sessions shown here come from the sample workspace.
        </div>
      ) : null}

      {(overlaps.data ?? []).length > 0 ? (
        <Section title="Overlapping work areas" note="A warning only. Houston compares the paths agents declared; it does not lock files or stop either agent.">
          <ul className="plain-list">
            {(overlaps.data ?? []).map((overlap) => (
              <li key={`${overlap.firstSessionId}:${overlap.secondSessionId}:${overlap.path}`}>
                <span className="badge badge-attention">{overlap.certainty === 'declared' ? 'Overlap' : 'Possible overlap'}</span>
                <span className="grow">
                  {names.get(overlap.firstSessionId) ?? 'A session'} and {names.get(overlap.secondSessionId) ?? 'another session'} both declared <span className="mono">{overlap.path}</span>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Sessions" flush note="Status is what each agent reported. A session that has not reported for 15 minutes is shown as stale.">
        {open.length === 0 ? <div className="empty">No agent has a session on this project.</div> : null}
        <ul className="rows">
          {open.map((session) => (
            <li className="row" key={session.id}>
              <div className="row-main">
                <div className="row-title">{session.agentName}</div>
                <div className="row-sub wrap">
                  {session.clientName} ·{' '}
                  {session.taskId ? (
                    <a className="link" href={hrefWithQuery(route, { task: session.taskId })}>
                      {session.taskDisplayId}
                    </a>
                  ) : (
                    'no task'
                  )}{' '}
                  · {lastReported(session)}
                  {session.scopes.length > 0 ? ` · declared ${session.scopes.join(', ')}` : ''}
                  {session.statusNote ? ` · “${session.statusNote}”` : ''}
                </div>
              </div>
              <div className="row-meta">
                <SessionBadge state={session.state} />
                <button
                  className="button button-small"
                  type="button"
                  title="Ends the session in Houston and returns its task to the board. The agent process itself is not touched."
                  onClick={() => void act.run((c) => c.endAgentSession(session.id, true))}
                >
                  End and release task
                </button>
              </div>
            </li>
          ))}
        </ul>
      </Section>

      {ended.length > 0 ? (
        <Section title="Ended sessions" flush>
          <ul className="rows">
            {ended.map((session) => (
              <li className="row" key={session.id}>
                <div className="row-main">
                  <div className="row-title">{session.agentName}</div>
                  <div className="row-sub">
                    {session.clientName} · {lastReported(session)}
                  </div>
                </div>
                <div className="row-meta">
                  <SessionBadge state={session.state} />
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
