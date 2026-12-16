// Small shared pieces. Native elements are used wherever one exists (dialog, select,
// input type=date), so keyboard and screen-reader behaviour comes from the platform.

import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { AttentionReason, Priority, Progress, ProjectStatus, SessionState, Task } from '../domain/types';
import type { ProdometerError } from '../services/client';
import { Ticker } from './Ticker';
import { playDialogExit } from './dialogExit';
import { PRIORITY_LABEL, PROJECT_STATUS_LABEL, SESSION_STATE_LABEL, dueLabel, reasonLabel, reasonTone } from './format';

export function Dialog({ title, onClose, wide, className, footer, children }: { title: ReactNode; onClose: () => void; wide?: boolean; className?: string; footer?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = ref.current;
    if (!element || element.open) return;
    if (typeof element.showModal === 'function') element.showModal();
    else element.setAttribute('open', '');
  }, []);

  // Every close path ends with the parent removing the dialog; as it goes, its exit plays.
  // Still attached means StrictMode's rehearsal of an unmount, not a real one.
  useEffect(() => {
    const element = ref.current;
    return () => {
      if (element && !element.isConnected) playDialogExit(element);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={['dialog', wide ? 'dialog-wide' : null, className].filter(Boolean).join(' ')}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="dialog-header">
        <h2 className="dialog-title" id={titleId}>
          {title}
        </h2>
        <button className="button button-quiet button-small" type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="dialog-body">{children}</div>
      {footer ? <div className="dialog-footer form-actions">{footer}</div> : null}
    </dialog>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
    </label>
  );
}

/** The message for one field, if the refusal names it. */
export function fieldError(error: ProdometerError | null, field: string): string | null {
  return error && error.field === field ? error.message : null;
}

/** Shows a refusal that is not tied to a field already shown beside its control. */
export function ErrorNote({ error, fields = [] }: { error: ProdometerError | null | undefined; fields?: string[] }) {
  if (!error || (error.field && fields.includes(error.field))) return null;
  return (
    <div className="note note-error" role="alert">
      {error.message}
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return <div className="empty">Loading {what}…</div>;
}

export function ProgressBar({ progress }: { progress: Progress }) {
  return (
    <div className="progress-cell" title={progress.basis}>
      <div className="progress">
        <div className="progress-track">{progress.percent === null ? null : <div className="progress-fill" style={{ width: `${progress.percent}%` }} />}</div>
        <span className="progress-value">{progress.percent === null ? '—' : <Ticker value={progress.percent} format={(n) => `${n}%`} />}</span>
      </div>
      <div className="row-sub">{progress.basis}</div>
    </div>
  );
}

const PROJECT_STATUS_TONE: Record<ProjectStatus, string> = {
  planning: 'badge',
  active: 'badge badge-accent',
  on_hold: 'badge badge-attention',
  maintenance: 'badge badge-ok',
  completed: 'badge badge-ok',
  archived: 'badge badge-stale',
};

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return <span className={PROJECT_STATUS_TONE[status]}>{PROJECT_STATUS_LABEL[status]}</span>;
}

const SESSION_TONE: Record<SessionState, string> = {
  idle: 'badge',
  working: 'badge badge-accent',
  blocked: 'badge badge-blocked',
  awaiting_review: 'badge badge-review',
  completed: 'badge badge-ok',
  stale: 'badge badge-stale',
  ended: 'badge badge-plain',
};

export function SessionBadge({ state }: { state: SessionState }) {
  return <span className={SESSION_TONE[state]}>{SESSION_STATE_LABEL[state]}</span>;
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  if (priority === 'medium' || priority === 'low') return null;
  return <span className={priority === 'urgent' ? 'badge badge-attention' : 'badge badge-plain'}>{PRIORITY_LABEL[priority]}</span>;
}

export function ReasonBadges({ reasons }: { reasons: AttentionReason[] }) {
  return (
    <>
      {reasons.map((reason) => {
        const tone = reasonTone(reason);
        return (
          <span key={reason.kind} className={tone === 'plain' ? 'badge badge-plain' : `badge badge-${tone}`}>
            {reasonLabel(reason)}
          </span>
        );
      })}
    </>
  );
}

/**
 * The badges that say what state a task is in beyond its column. A task card shows its
 * priority as an icon of its own, so it leaves the priority badge out (`withPriority`).
 */
export function TaskBadges({ task, withPriority = true }: { task: Pick<Task, 'isBlocked' | 'priority' | 'dueDate' | 'status' | 'reviewState'>; withPriority?: boolean }) {
  const due = task.dueDate && task.status !== 'done' ? dueLabel(task.dueDate) : null;
  return (
    <>
      {task.isBlocked ? <span className="badge badge-blocked">Blocked</span> : null}
      {task.status === 'in_progress' && task.reviewState === 'changes_requested' ? <span className="badge badge-review">Changes requested</span> : null}
      {withPriority ? <PriorityBadge priority={task.priority} /> : null}
      {due ? <span className={due.overdue ? 'badge badge-attention' : 'badge badge-plain'}>{due.text}</span> : null}
    </>
  );
}

export function assigneeLabel(task: Pick<Task, 'assignee'>): string {
  if (!task.assignee) return 'Unassigned';
  return task.assignee.kind === 'human' ? 'You' : task.assignee.agentName;
}

export function EmptyPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty-page">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function Section({ title, actions, note, flush, children }: { title: ReactNode; actions?: ReactNode; note?: ReactNode; flush?: boolean; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-header">
        <h2 className="widget-title">{title}</h2>
        <span className="spacer" />
        {actions}
      </div>
      <div className={flush ? 'section-body flush' : 'section-body'}>{children}</div>
      {note ? <div className="widget-note">{note}</div> : null}
    </section>
  );
}
