// The Inbox: everything waiting on the human, and nothing else.
//
// Items are raised by fixed rules (a task submitted for review, a blocker, a deadline,
// a claim held by a quiet session, a proposed context change, a captured request) and
// close by themselves when the cause is dealt with.

import { useState } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href, hrefWithQuery, useRoute, type Route } from '../../app/router';
import type { Notification } from '../../domain/types';
import { ErrorNote, Loading, Section } from '../../ui/components';
import { NOTIFICATION_KIND_LABEL, timeAgo } from '../../ui/format';
import { CommunicationList } from '../communications/Communications';

/** Where "Open" takes you for a notification, or `null` when there is nowhere better than here. */
export function notificationHref(item: Notification, route: Route): string | null {
  if (item.entityKind === 'task' && item.entityId) return hrefWithQuery(route, { task: item.entityId });
  if (item.entityKind === 'proposal' && item.projectId) return href(`/projects/${item.projectId}/context`);
  if (item.entityKind === 'communication') return item.projectId ? href(`/projects/${item.projectId}/communications`) : href('/inbox');
  if (item.projectId) return href(`/projects/${item.projectId}`);
  return null;
}

const SEVERITY_TONE: Record<Notification['severity'], string> = { urgent: 'badge badge-blocked', attention: 'badge badge-review', info: 'badge' };

export function NotificationRows({ items, compact }: { items: Notification[]; compact?: boolean }) {
  const route = useRoute();
  const act = useAct();
  const projects = useLoad(['projects', 'all'], (c) => c.listProjects({ includeArchived: true }));
  const projectName = (id: string | null) => projects.data?.find((p) => p.project.id === id)?.project.name;

  return (
    <>
      <ErrorNote error={act.error} />
      <ul className="rows">
        {items.map((item) => {
          const target = notificationHref(item, route);
          const sub = [projectName(item.projectId), item.body, timeAgo(item.createdAt)].filter(Boolean).join(' · ');
          return (
            <li className={item.isRead || item.state !== 'open' ? 'row' : 'row unread'} key={item.id}>
              <div className="row-main">
                <div className={compact ? 'row-title' : 'row-title wrap'}>{item.title}</div>
                <div className={compact ? 'row-sub' : 'row-sub wrap'}>{sub}</div>
              </div>
              <div className="row-meta">
                {item.state === 'open' ? <span className={SEVERITY_TONE[item.severity]}>{NOTIFICATION_KIND_LABEL[item.kind]}</span> : <span className="badge badge-plain">{item.state === 'resolved' ? 'Dealt with' : 'Dismissed'}</span>}
                {target ? (
                  <a className="button button-small" href={target} onClick={() => (item.isRead ? undefined : void act.run((c) => c.markNotificationRead(item.id, true)))}>
                    Open
                  </a>
                ) : null}
                {!compact && item.state === 'open' ? (
                  <>
                    <button className="button button-quiet button-small" type="button" onClick={() => void act.run((c) => c.markNotificationRead(item.id, !item.isRead))}>
                      {item.isRead ? 'Mark unread' : 'Mark read'}
                    </button>
                    <button
                      className="button button-quiet button-small"
                      type="button"
                      title="Hides this item without dealing with its cause. It will not be raised again."
                      onClick={() => void act.run((c) => c.closeNotification(item.id, 'dismissed'))}
                    >
                      Dismiss
                    </button>
                  </>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function InboxPage() {
  const [includeClosed, setIncludeClosed] = useState(false);
  const items = useLoad(['notifications', includeClosed ? 'all' : 'open'], (c) => c.listNotifications({ includeClosed }));
  const open = (items.data ?? []).filter((item) => item.state === 'open').length;

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Inbox</h1>
        <span className="page-summary">{items.data ? (open === 0 ? 'Nothing is waiting on you' : `${open} waiting on you`) : ''}</span>
        <div className="actions">
          <label className="check muted">
            <input type="checkbox" checked={includeClosed} onChange={(e) => setIncludeClosed(e.target.checked)} />
            Show closed
          </label>
          <a className="button button-primary" href={href('/inbox', { new: 'request' })}>
            Capture request
          </a>
        </div>
      </header>
      <div className="page-body">
        <div className="stack">
          <Section title="Needs you" flush note="Items close by themselves when the cause is dealt with. Dismissing hides one without dealing with it.">
            <ErrorNote error={items.error} />
            {items.isPending ? <Loading what="inbox" /> : null}
            {items.data?.length === 0 ? <div className="empty">Nothing here. Reviews, blockers, deadlines, approvals and captured requests appear as they come up.</div> : null}
            <NotificationRows items={items.data ?? []} />
          </Section>
          <Section title="Captured requests and conversations" flush>
            <CommunicationList />
          </Section>
        </div>
      </div>
    </>
  );
}
