import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { PRIORITIES, type Communication, type Id, type Priority, type Task } from '../../domain/types';
import type { TaskInput } from '../../services/client';
import { Dialog, ErrorNote, Field, fieldError } from '../../ui/components';
import { PRIORITY_LABEL } from '../../ui/format';

type StartStatus = NonNullable<TaskInput['status']>;

const START_STATUSES: Array<{ value: StartStatus; label: string }> = [
  { value: 'backlog', label: 'Backlog' },
  { value: 'todo', label: 'To Do' },
  { value: 'in_progress', label: 'In Progress' },
];

/**
 * Creates a task. When `from` is given, the task is created from that captured request,
 * which links the two and marks the request as converted.
 */
export function NewTaskDialog({ projectId, from, onClose, onCreated }: { projectId?: Id | undefined; from?: Communication; onClose: () => void; onCreated?: (task: Task) => void }) {
  const act = useAct();
  const projects = useLoad(['projects', 'active'], (c) => c.listProjects());
  const [project, setProject] = useState<Id>(projectId ?? from?.projectId ?? '');
  const [title, setTitle] = useState(from?.subject ?? '');
  const [description, setDescription] = useState(from?.body ?? '');
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [status, setStatus] = useState<StartStatus>('backlog');
  const [priority, setPriority] = useState<Priority>('medium');
  const [dueDate, setDueDate] = useState('');

  const chosen = project || projects.data?.[0]?.project.id || '';

  function submit(event: FormEvent) {
    event.preventDefault();
    const input: TaskInput = { projectId: chosen, title, description, acceptanceCriteria, status, priority, dueDate: dueDate || null };
    void act.run(
      (c) => (from ? c.convertCommunicationToTask(from.id, input) : c.createTask(input)),
      (task) => (onCreated ? onCreated(task) : onClose()),
    );
  }

  return (
    <Dialog title={from ? 'Make a task from this request' : 'New task'} onClose={onClose}>
      {projects.data?.length === 0 ? (
        <p className="muted">A task belongs to a project. Create a project first.</p>
      ) : (
        <form className="form" onSubmit={submit}>
          <Field label="Project" error={fieldError(act.error, 'projectId')}>
            <select className="select" value={chosen} onChange={(e) => setProject(e.target.value)}>
              {(projects.data ?? []).map(({ project: p }) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Title" error={fieldError(act.error, 'title')}>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required />
          </Field>
          <Field label="Description">
            <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Acceptance criteria" hint="What must be true for you to accept the work. Agents are shown this.">
            <textarea className="textarea" value={acceptanceCriteria} onChange={(e) => setAcceptanceCriteria(e.target.value)} />
          </Field>
          <div className="form-row">
            <Field label="Column">
              <select className="select" value={status} onChange={(e) => setStatus(e.target.value as StartStatus)}>
                {START_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Due date" error={fieldError(act.error, 'dueDate')}>
              <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          </div>
          <ErrorNote error={act.error} fields={['projectId', 'title', 'dueDate']} />
          <div className="form-actions">
            <button className="button" type="button" onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" type="submit" disabled={act.busy || !chosen}>
              Create task
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
