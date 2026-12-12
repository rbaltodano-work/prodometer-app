// Everything about one task. Opened from any page by putting ?task=<id> in the address.

import { useState, type FormEvent } from 'react';
import { useAct, useLoad, type Act } from '../../app/client';
import { PRIORITIES, TASK_STATUSES, type TaskDetail } from '../../domain/types';
import { Dialog, ErrorNote, Field, Loading, TaskBadges, assigneeLabel, fieldError } from '../../ui/components';
import { PRIORITY_LABEL, SOURCE_LABEL, TASK_STATUS_LABEL, formatDateTime, timeAgo } from '../../ui/format';
import { Select } from '../../ui/Select';
import { COMMIT_ICON, DELETE_ICON, MILESTONE_ICON, MOVE_DOWN_ICON, MOVE_UP_ICON, NONE_ICON, PRIORITY_ICON, PULL_REQUEST_ICON, REPOSITORY_ICON, TASK_STATUS_ICON, enumOptions } from '../../ui/icons';
import { DatePicker } from '../../ui/DatePicker';
import { Ticker } from '../../ui/Ticker';
import { LinkedText } from '../../ui/LinkedText';
import { linesLabel } from '../../ui/diffRows';
import { ProjectColorProvider } from '../../ui/ProjectColor';
import { TaskChanges } from './TaskChanges';
import type { PullRequestStatus, TaskLink } from '../../domain/types';

export function TaskDialog({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const task = useLoad(['task', taskId], (c) => c.getTask(taskId));

  return (
    <Dialog
      wide
      onClose={onClose}
      title={
        task.data ? (
          <>
            <span className="mono faint">{task.data.displayId}</span> {task.data.title}
          </>
        ) : (
          'Task'
        )
      }
    >
      {task.isPending ? <Loading what="task" /> : null}
      {task.error ? <ErrorNote error={task.error} /> : null}
      {task.data ? <TaskBody task={task.data} onClose={onClose} /> : null}
    </Dialog>
  );
}

/** The task's page, with the calendars in it in its project's colour. */
function TaskBody({ task, onClose }: { task: TaskDetail; onClose: () => void }) {
  const project = useLoad(['project', task.projectId], (c) => c.getProject(task.projectId));
  return (
    <ProjectColorProvider color={project.data?.project.color}>
      <TaskBodyContent task={task} onClose={onClose} />
    </ProjectColorProvider>
  );
}

function TaskBodyContent({ task, onClose }: { task: TaskDetail; onClose: () => void }) {
  const act = useAct();
  const project = useLoad(['project', task.projectId], (c) => c.getProject(task.projectId));
  const [editing, setEditing] = useState(false);

  return (
    <div className="detail">
      <div className="detail-main">
        <div className="card-badges">
          <span className="badge badge-plain">{TASK_STATUS_LABEL[task.status]}</span>
          <TaskBadges task={task} />
        </div>

        <ErrorNote error={act.error} fields={['title', 'dueDate', 'reason', 'note', 'text', 'sha', 'url', 'body']} />

        <ReviewPanel task={task} act={act} />
        <BlockedPanel task={task} act={act} />

        {editing ? (
          <EditForm task={task} act={act} onDone={() => setEditing(false)} />
        ) : (
          <>
            <div>
              <div className="subhead">Description</div>
              {task.description ? <p className="prose"><LinkedText text={task.description} /></p> : <p className="faint">None written.</p>}
            </div>
            <div>
              <div className="subhead">Acceptance criteria</div>
              {task.acceptanceCriteria ? <p className="prose"><LinkedText text={task.acceptanceCriteria} /></p> : <p className="faint">None written.</p>}
            </div>
            <div>
              <button className="button button-small" type="button" onClick={() => setEditing(true)}>
                Edit title and text
              </button>
            </div>
          </>
        )}

        <Checklist task={task} act={act} />
        <Dependencies task={task} act={act} />
        <Links task={task} act={act} />
        <TaskChanges task={task} />
        <Comments task={task} act={act} />
      </div>

      <div className="detail-side">
        <DeleteTask task={task} act={act} onDeleted={onClose} />

        <Field label="Column">
          <Select
            value={task.status}
            options={enumOptions(TASK_STATUSES, TASK_STATUS_LABEL, TASK_STATUS_ICON)}
            onChange={(status) => void act.run((c) => c.moveTask(task.id, { status }))}
          />
        </Field>
        <PlaceInColumn task={task} act={act} />
        <Field label="Priority">
          <Select
            value={task.priority}
            options={enumOptions(PRIORITIES, PRIORITY_LABEL, PRIORITY_ICON)}
            onChange={(priority) => void act.run((c) => c.updateTask(task.id, { priority }))}
          />
        </Field>
        <Field label="Due date" error={fieldError(act.error, 'dueDate')}>
          <DatePicker value={task.dueDate ?? ''} onChange={(iso) => void act.run((c) => c.updateTask(task.id, { dueDate: iso || null }))} />
        </Field>
        <Field label="Milestone">
          <Select
            value={task.milestoneId ?? ''}
            options={[{ value: '', label: 'None', icon: NONE_ICON }, ...(project.data?.milestones ?? []).map((m) => ({ value: m.id, label: m.title, icon: MILESTONE_ICON }))]}
            onChange={(id) => void act.run((c) => c.updateTask(task.id, { milestoneId: id || null }))}
          />
        </Field>
        <Field label="Repository">
          <Select
            value={task.repositoryId ?? ''}
            options={[{ value: '', label: 'None', icon: NONE_ICON }, ...(project.data?.repositories ?? []).map((r) => ({ value: r.id, label: r.name, icon: REPOSITORY_ICON }))]}
            onChange={(id) => void act.run((c) => c.updateTask(task.id, { repositoryId: id || null }))}
          />
        </Field>

        <div>
          <div className="subhead">Assignee</div>
          <p>{assigneeLabel(task)}</p>
          <div className="inline-form" style={{ marginTop: 'var(--space-2)' }}>
            {task.assignee?.kind !== 'human' ? (
              <button className="button button-small" type="button" onClick={() => void act.run((c) => c.assignTaskToMe(task.id))}>
                {task.assignee ? 'Take over' : 'Assign to me'}
              </button>
            ) : null}
            {task.assignee ? (
              <button className="button button-small" type="button" onClick={() => void act.run((c) => c.releaseTask(task.id))}>
                Release
              </button>
            ) : null}
          </div>
        </div>

        <dl className="facts">
          <dt>Project</dt>
          <dd>{project.data?.project.name ?? '…'}</dd>
          <dt>Created</dt>
          <dd>
            {formatDateTime(task.createdAt)} by {SOURCE_LABEL[task.createdBy].toLowerCase()}
          </dd>
          {task.completedAt ? (
            <>
              <dt>Completed</dt>
              <dd>{formatDateTime(task.completedAt)} by you</dd>
            </>
          ) : null}
        </dl>
      </div>
    </div>
  );
}

function ReviewPanel({ task, act }: { task: TaskDetail; act: Act }) {
  const [note, setNote] = useState('');
  if (task.status !== 'in_review') {
    if (task.reviewState === 'changes_requested') {
      return (
        <div className="panel panel-review">
          <div className="panel-title">You asked for changes</div>
          {task.reviewNote ? <p className="prose"><LinkedText text={task.reviewNote} /></p> : <p className="prose">In your comments on the changed lines, below.</p>}
        </div>
      );
    }
    return null;
  }
  return (
    <div className="panel panel-review">
      <div className="panel-title">Waiting for your review</div>
      <p className="prose">{task.reviewSummary ? <LinkedText text={task.reviewSummary} /> : 'No summary was given.'}</p>
      <Field label="Note" hint="Needed to ask for changes, unless you left comments on the changed lines." error={fieldError(act.error, 'note')}>
        <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="inline-form">
        <button className="button button-primary" type="button" disabled={act.busy} onClick={() => void act.run((c) => c.decideReview(task.id, 'approve', note || undefined), () => setNote(''))}>
          Approve and mark Done
        </button>
        <button className="button" type="button" disabled={act.busy} onClick={() => void act.run((c) => c.decideReview(task.id, 'request_changes', note), () => setNote(''))}>
          Request changes
        </button>
      </div>
      <p className="field-hint">Only you can complete a task. An agent can bring one this far and no further.</p>
    </div>
  );
}

function BlockedPanel({ task, act }: { task: TaskDetail; act: Act }) {
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);
  if (task.isBlocked) {
    return (
      <div className="panel panel-blocked">
        <div className="panel-title">Blocked</div>
        <p className="prose"><LinkedText text={task.blockedReason ?? ''} /></p>
        <div>
          <button className="button button-small" type="button" onClick={() => void act.run((c) => c.setTaskBlocked(task.id, null))}>
            Clear blocker
          </button>
        </div>
      </div>
    );
  }
  if (task.status === 'done') return null;
  if (!open) {
    return (
      <div>
        <button className="button button-small" type="button" onClick={() => setOpen(true)}>
          Mark as blocked
        </button>
      </div>
    );
  }
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void act.run((c) => c.setTaskBlocked(task.id, reason), () => {
          setReason('');
          setOpen(false);
        });
      }}
    >
      <Field label="What is it waiting on?" error={fieldError(act.error, 'reason')}>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </Field>
      <div className="inline-form">
        <button className="button" type="submit">
          Mark as blocked
        </button>
        <button className="button button-quiet" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EditForm({ task, act, onDone }: { task: TaskDetail; act: Act; onDone: () => void }) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(task.acceptanceCriteria);

  function submit(event: FormEvent) {
    event.preventDefault();
    void act.run((c) => c.updateTask(task.id, { title, description, acceptanceCriteria }, task.version), onDone);
  }

  return (
    <form className="form" onSubmit={submit}>
      <Field label="Title" error={fieldError(act.error, 'title')}>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
      </Field>
      <Field label="Description">
        <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="Acceptance criteria">
        <textarea className="textarea" value={acceptanceCriteria} onChange={(e) => setAcceptanceCriteria(e.target.value)} />
      </Field>
      <div className="inline-form">
        <button className="button button-primary" type="submit" disabled={act.busy}>
          Save
        </button>
        <button className="button button-quiet" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Checklist({ task, act }: { task: TaskDetail; act: Act }) {
  const [text, setText] = useState('');
  const done = task.checklist.filter((item) => item.isDone).length;
  return (
    <div>
      <div className="subhead">
        Checklist
        {task.checklist.length > 0 ? (
          <>
            {' · '}
            <Ticker value={done} /> of <Ticker value={task.checklist.length} />
          </>
        ) : null}
      </div>
      <ul className="plain-list">
        {task.checklist.map((item) => (
          <li key={item.id}>
            <label className="check grow">
              <input type="checkbox" checked={item.isDone} onChange={(e) => void act.run((c) => c.setChecklistItemDone(item.id, e.target.checked))} />
              <span className={item.isDone ? 'done-text' : undefined}>{item.text}</span>
            </label>
            <button className="button button-quiet button-small" type="button" aria-label={`Remove "${item.text}"`} onClick={() => void act.run((c) => c.removeChecklistItem(item.id))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form
        className="inline-form"
        style={{ marginTop: 'var(--space-2)' }}
        onSubmit={(event) => {
          event.preventDefault();
          void act.run((c) => c.addChecklistItem(task.id, text), () => setText(''));
        }}
      >
        <input className="input" aria-label="New checklist item" placeholder="Add an item" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="button" type="submit" disabled={!text.trim()}>
          Add
        </button>
      </form>
    </div>
  );
}

function Dependencies({ task, act }: { task: TaskDetail; act: Act }) {
  const siblings = useLoad(['tasks', task.projectId], (c) => c.listTasks({ projectId: task.projectId, includeArchivedProjects: true }));
  const taken = new Set([task.id, ...task.dependsOn.map((d) => d.id)]);
  const choices = (siblings.data ?? []).filter((t) => !taken.has(t.id));
  return (
    <div>
      <div className="subhead">Depends on</div>
      {task.dependsOn.length === 0 ? <p className="faint">Nothing. A task with unfinished dependencies cannot be claimed by an agent.</p> : null}
      <ul className="plain-list">
        {task.dependsOn.map((dep) => (
          <li key={dep.id}>
            <span className="mono faint">{dep.displayId}</span>
            <span className="grow">{dep.title}</span>
            <span className={dep.status === 'done' ? 'badge badge-ok' : 'badge badge-plain'}>{TASK_STATUS_LABEL[dep.status]}</span>
            <button className="button button-quiet button-small" type="button" aria-label={`Remove dependency on ${dep.displayId}`} onClick={() => void act.run((c) => c.removeDependency(task.id, dep.id))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      {choices.length > 0 ? (
        <Select
          style={{ marginTop: 'var(--space-2)' }}
          aria-label="Add a dependency"
          value=""
          placeholder="Add a task this one depends on…"
          options={choices.map((t) => ({ value: t.id, label: `${t.displayId} ${t.title}`, icon: TASK_STATUS_ICON[t.status] }))}
          onChange={(id) => void act.run((c) => c.addDependency(task.id, id))}
        />
      ) : null}
    </div>
  );
}

function Links({ task, act }: { task: TaskDetail; act: Act }) {
  const [kind, setKind] = useState<'commit' | 'pull_request'>('commit');
  const [value, setValue] = useState('');
  return (
    <div>
      <div className="subhead">Commits and pull requests</div>
      {task.links.length === 0 ? <p className="faint">None linked.</p> : null}
      <ul className="plain-list">
        {task.links.map((link) => (
          <li key={link.id}>
            <span className="badge badge-plain">{link.kind === 'commit' ? 'Commit' : 'Pull request'}</span>
            <span className="grow">
              {link.kind === 'commit' ? <span className="mono">{link.commitSha?.slice(0, 10)}</span> : null}
              {link.url ? (
                <a className="link" href={link.url} target="_blank" rel="noreferrer noopener">
                  {link.url}
                </a>
              ) : null}{' '}
              {link.title}
              {link.kind === 'pull_request' ? <PullRequestLine link={link} /> : null}
            </span>
            <button className="button button-quiet button-small" type="button" aria-label="Remove link" onClick={() => void act.run((c) => c.removeLink(link.id))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form
        className="inline-form"
        style={{ marginTop: 'var(--space-2)' }}
        onSubmit={(event) => {
          event.preventDefault();
          void act.run((c) => (kind === 'commit' ? c.linkCommit(task.id, value) : c.linkPullRequest(task.id, value)), () => setValue(''));
        }}
      >
        <Select<'commit' | 'pull_request'>
          style={{ flex: '0 0 auto' }}
          aria-label="Kind of link"
          value={kind}
          options={[
            { value: 'commit', label: 'Commit', icon: COMMIT_ICON },
            { value: 'pull_request', label: 'Pull request', icon: PULL_REQUEST_ICON },
          ]}
          onChange={setKind}
        />
        <input className="input" aria-label={kind === 'commit' ? 'Commit hash' : 'Pull request address'} placeholder={kind === 'commit' ? 'Commit hash' : 'https://…'} value={value} onChange={(e) => setValue(e.target.value)} />
        <button className="button" type="submit" disabled={!value.trim()}>
          Link
        </button>
      </form>
      {fieldError(act.error, 'sha') || fieldError(act.error, 'url') ? (
        <p className="field-error" role="alert">
          {fieldError(act.error, 'sha') ?? fieldError(act.error, 'url')}
        </p>
      ) : null}
    </div>
  );
}

const PR_STATE_LABEL = { open: 'Open', closed: 'Closed', merged: 'Merged' } as const;
const REVIEW_LABEL = { approved: 'approved', changes_requested: 'changes requested', review_required: 'review required' } as const;

/** One line of what GitHub says about a pull request: its state, review and checks. */
export function pullRequestSummary(status: PullRequestStatus): string {
  const parts: string[] = [];
  if (status.prState) parts.push(status.isDraft && status.prState === 'open' ? 'Draft' : PR_STATE_LABEL[status.prState]);
  if (status.reviewDecision) parts.push(REVIEW_LABEL[status.reviewDecision]);
  const { passed, failed, pending } = status.checks;
  if (passed + failed + pending > 0) {
    const checks = [`${passed} passed`];
    if (failed > 0) checks.push(`${failed} failed${status.failingChecks.length ? ` (${status.failingChecks.join(', ')})` : ''}`);
    if (pending > 0) checks.push(`${pending} running`);
    parts.push(`checks: ${checks.join(', ')}`);
  } else if (status.prState) {
    parts.push('no checks');
  }
  return parts.join(' · ');
}

function PullRequestLine({ link }: { link: TaskLink }) {
  const status = useLoad(['pullRequestStatus', link.id], (c) => c.pullRequestStatus(link.id), { keepPrevious: true });
  const s = status.data;
  if (!s || s.state === 'unavailable') return null;
  if (s.state !== 'ok') return <span className="pr-status faint">{s.message}</span>;
  const tone = s.checks.failed > 0 || s.reviewDecision === 'changes_requested' ? 'pr-status-bad' : s.prState === 'merged' || (s.checks.passed > 0 && s.checks.pending === 0) ? 'pr-status-good' : '';
  return (
    <span className={`pr-status ${tone}`} title={`Read from GitHub ${timeAgo(s.checkedAt)}`}>
      {pullRequestSummary(s)}
      {s.number !== null ? <span className="faint"> · #{s.number}</span> : null}
    </span>
  );
}

const COMMENT_KIND_LABEL = { comment: null, progress: 'Progress', blocker: 'Blocker', review: 'Review' } as const;

function Comments({ task, act }: { task: TaskDetail; act: Act }) {
  const [body, setBody] = useState('');
  return (
    <div>
      <div className="subhead">Notes and reports</div>
      {task.comments.length === 0 ? <p className="faint">Nothing yet.</p> : null}
      {task.comments.map((comment) => (
        <div className="comment" key={comment.id}>
          <div className="comment-meta">
            <strong>{comment.authorKind === 'human' ? 'You' : comment.authorLabel}</strong>
            {COMMENT_KIND_LABEL[comment.kind] ? <span className="badge badge-plain">{COMMENT_KIND_LABEL[comment.kind]}</span> : null}
            {comment.anchor ? (
              <span className="mono">
                on {comment.anchor.path} {comment.anchor.side === 'old' ? 'old ' : ''}
                {linesLabel(comment.anchor.lineStart, comment.anchor.lineEnd)} · {comment.anchor.commitSha.slice(0, 7)}
              </span>
            ) : null}
            <span title={formatDateTime(comment.createdAt)}>{timeAgo(comment.createdAt)}</span>
          </div>
          <p className="prose"><LinkedText text={comment.body} /></p>
        </div>
      ))}
      <form
        className="form"
        style={{ marginTop: 'var(--space-2)' }}
        onSubmit={(event) => {
          event.preventDefault();
          void act.run((c) => c.addComment(task.id, body), () => setBody(''));
        }}
      >
        <textarea className="textarea" aria-label="Add a note" placeholder="Add a note" value={body} onChange={(e) => setBody(e.target.value)} />
        <div>
          <button className="button" type="submit" disabled={!body.trim()}>
            Add note
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * The task's place in its column, with buttons to move it one place up or down: the keyboard
 * way to do what dragging a card within a column does. Order is kept per project and column.
 */
function PlaceInColumn({ task, act }: { task: TaskDetail; act: Act }) {
  // The same read as the project's board, so both agree on the order.
  const tasks = useLoad(['tasks', task.projectId], (c) => c.listTasks({ projectId: task.projectId, includeArchivedProjects: true }));
  const column = (tasks.data ?? []).filter((t) => t.status === task.status);
  const index = column.findIndex((t) => t.id === task.id);
  if (index < 0) return null;
  const others = column.filter((t) => t.id !== task.id);

  /** Puts the task at `to` among the other cards in its column. */
  function moveTo(to: number) {
    void act.run((c) => c.moveTask(task.id, { status: task.status, aboveTaskId: others[to - 1]?.id ?? null, belowTaskId: others[to]?.id ?? null }));
  }

  return (
    <div>
      <div className="subhead">
        Place in column: {index + 1} of {column.length}
      </div>
      <div className="inline-form">
        <button className="button button-small" type="button" disabled={act.busy || index === 0} onClick={() => moveTo(index - 1)}>
          <MOVE_UP_ICON className="icon-sm" aria-hidden="true" />
          Move up
        </button>
        <button className="button button-small" type="button" disabled={act.busy || index === column.length - 1} onClick={() => moveTo(index + 1)}>
          <MOVE_DOWN_ICON className="icon-sm" aria-hidden="true" />
          Move down
        </button>
      </div>
    </div>
  );
}

function DeleteTask({ task, act, onDeleted }: { task: TaskDetail; act: Act; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <div>
        <button className="button button-danger button-small" type="button" onClick={() => setConfirming(true)}>
          <DELETE_ICON className="icon-sm" aria-hidden="true" />
          Delete task
        </button>
      </div>
    );
  }
  return (
    <div className="panel panel-blocked">
      <p>Delete {task.displayId} with its checklist, notes and links? This cannot be undone.</p>
      <div className="inline-form">
        <button className="button button-danger button-small" type="button" onClick={() => void act.run((c) => c.deleteTask(task.id), onDeleted)}>
          Delete
        </button>
        <button className="button button-quiet button-small" type="button" onClick={() => setConfirming(false)}>
          Keep
        </button>
      </div>
    </div>
  );
}
