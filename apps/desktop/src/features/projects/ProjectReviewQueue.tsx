import { useAct, useLoad } from '../../app/client';
import { href, useRoute } from '../../app/router';
import type { Id, NotificationKind } from '../../domain/types';
import { ErrorNote, Section } from '../../ui/components';
import { notificationHref } from '../inbox/InboxPage';

const REVIEW_KINDS: ReadonlySet<NotificationKind> = new Set(['task_review', 'context_approval', 'manual_request']);

export function ProjectReviewQueue({ projectId }: { projectId: Id }) {
  const route = useRoute();
  const act = useAct();
  const notifications = useLoad(['notifications', 'open'], (client) => client.listNotifications({ includeClosed: false }));
  const items = (notifications.data ?? []).filter((item) => item.projectId === projectId && item.state === 'open' && REVIEW_KINDS.has(item.kind));

  if (items.length === 0) return null;

  return (
    <Section title={<a className="overview-module-link" href={href('/inbox')}>Needs your review</a>} flush>
      <ErrorNote error={act.error} />
      <ul className="rows">
        {items.map((item) => (
          <li key={item.id}>
            <a
              className={item.isRead ? 'row' : 'row unread'}
              href={notificationHref(item, route) ?? href('/inbox')}
              onClick={() => { if (!item.isRead) void act.run((client) => client.markNotificationRead(item.id, true)); }}
            >
              <div className="row-main">
                <div className="row-title wrap">{item.title}</div>
                {item.body ? <div className="row-sub">{item.body}</div> : null}
              </div>
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}
