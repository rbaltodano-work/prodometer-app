// Requests and conversations that happened away from the keyboard: someone asked for
// something in a hallway, on a call, in a meeting. Capture it in a few seconds, then
// either turn it into a task or archive it.

import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { CHANNELS, type Channel, type Communication, type Id } from '../../domain/types';
import { Dialog, ErrorNote, Field, Loading, fieldError } from '../../ui/components';
import { CHANNEL_LABEL, timeAgo } from '../../ui/format';
import { NewTaskDialog } from '../tasks/TaskForm';

export function CaptureDialog({ projectId, onClose }: { projectId?: Id | undefined; onClose: () => void }) {
  const act = useAct();
  const projects = useLoad(['projects', 'active'], (c) => c.listProjects());
  const [project, setProject] = useState<Id>(projectId ?? '');
  const [channel, setChannel] = useState<Channel>('in_person');
  const [counterpart, setCounterpart] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [isRequest, setIsRequest] = useState(true);

  function submit(event: FormEvent) {
    event.preventDefault();
    void act.run((c) => c.createCommunication({ projectId: project || null, channel, counterpart, subject, body, isRequest }), onClose);
  }

  return (
    <Dialog title="Capture a request or conversation" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Field label="What was said or asked" error={fieldError(act.error, 'subject')}>
          <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} autoFocus required />
        </Field>
        <div className="form-row">
          <Field label="How">
            <select className="select" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {CHANNEL_LABEL[c]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Who" hint="A role is enough.">
            <input className="input" value={counterpart} onChange={(e) => setCounterpart(e.target.value)} />
          </Field>
          <Field label="Project">
            <select className="select" value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">Not decided</option>
              {(projects.data ?? []).map(({ project: p }) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Details">
          <textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={isRequest} onChange={(e) => setIsRequest(e.target.checked)} />
          This asks me to do something (keep it in the Inbox until I deal with it)
        </label>
        <ErrorNote error={act.error} fields={['subject']} />
        <div className="form-actions">
          <button className="button" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={act.busy}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function CommunicationList({ projectId }: { projectId?: Id }) {
  const act = useAct();
  const list = useLoad(['communications', projectId ?? 'all'], (c) => c.listCommunications(projectId));
  const [converting, setConverting] = useState<Communication | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  if (list.isPending) return <Loading what="requests" />;
  const items = (list.data ?? []).filter((item) => showArchived || item.status !== 'archived');
  const archived = (list.data ?? []).length - (list.data ?? []).filter((item) => item.status !== 'archived').length;

  return (
    <>
      <ErrorNote error={list.error ?? act.error} />
      {items.length === 0 ? <div className="empty">Nothing captured.</div> : null}
      <ul className="rows">
        {items.map((item) => (
          <li className="row" key={item.id}>
            <div className="row-main">
              <div className="row-title wrap">{item.subject}</div>
              <div className="row-sub wrap">
                {CHANNEL_LABEL[item.channel]}
                {item.counterpart ? ` · ${item.counterpart}` : ''} · {timeAgo(item.occurredAt)}
                {item.body ? ` · ${item.body}` : ''}
              </div>
            </div>
            <div className="row-meta">
              {item.status === 'converted' ? <span className="badge badge-ok">Made into a task</span> : null}
              {item.status === 'archived' ? <span className="badge badge-plain">Archived</span> : null}
              {item.status === 'open' && item.isRequest ? <span className="badge badge-attention">Open request</span> : null}
              {item.status === 'open' ? (
                <>
                  <button className="button button-small" type="button" onClick={() => setConverting(item)}>
                    Make task
                  </button>
                  <button className="button button-quiet button-small" type="button" onClick={() => void act.run((c) => c.archiveCommunication(item.id))}>
                    Archive
                  </button>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {archived > 0 ? (
        <label className="check faint" style={{ padding: 'var(--space-2)' }}>
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show {archived} archived
        </label>
      ) : null}
      {converting ? <NewTaskDialog from={converting} projectId={converting.projectId ?? projectId} onClose={() => setConverting(null)} /> : null}
    </>
  );
}
