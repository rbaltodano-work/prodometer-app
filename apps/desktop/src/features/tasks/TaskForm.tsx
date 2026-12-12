import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { PRIORITIES, type Communication, type Id, type Priority, type Task } from '../../domain/types';
import type { TaskInput } from '../../services/client';
import { Dialog, ErrorNote, Field, fieldError } from '../../ui/components';
import { PRIORITY_LABEL } from '../../ui/format';
import { Select } from '../../ui/Select';
import { PRIORITY_ICON, PROJECT_ICON, TASK_STATUS_ICON, enumOptions } from '../../ui/icons';
import { DatePicker } from '../../ui/DatePicker';
import { ProjectColorProvider } from '../../ui/ProjectColor';

type StartStatus = NonNullable<TaskInput['status']>;

const START_STATUSES: Array<{ value: StartStatus; label: string }> = [
  { value: 'backlog', label: 'Backlog' },
  { value: 'todo', label: 'To Do' },
  { value: 'in_progress', label: 'In Progress' },
];

/** A column a new task can start in; In Review and Done are reached by working the task. */
export function startStatusOf(value: string | null | undefined): StartStatus | undefined {
  return START_STATUSES.find((s) => s.value === value)?.value;
}

/**
 * Creates a task. When `from` is given, the task is created from that captured request,
 * which links the two and marks the request as converted. `status` is the column it starts in.
 */
export function NewTaskDialog({ projectId, status: startIn, from, onClose, onCreated }: { projectId?: Id | undefined; status?: StartStatus | undefined; from?: Communication; onClose: () => void; onCreated?: (task: Task) => void }) {
  const act = useAct();
  const projects = useLoad(['projects', 'active'], (c) => c.listProjects());
  const [project, setProject] = useState<Id>(projectId ?? from?.projectId ?? '');
  const [title, setTitle] = useState(from?.subject ?? '');
  const [description, setDescription] = useState(from?.body ?? '');
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [status, setStatus] = useState<StartStatus>(startIn ?? 'backlog');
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
    <ProjectColorProvider color={projects.data?.find((p) => p.project.id === chosen)?.project.color}>
      <Dialog title={from ? 'Make a task from this request' : 'New task'} onClose={onClose}>
        {projects.data?.length === 0 ? (
          <p className="muted">A task belongs to a project. Create a project first.</p>
        ) : (
          <form className="form" onSubmit={submit}>
            <Field label="Project" error={fieldError(act.error, 'projectId')}>
              <Select value={chosen} options={(projects.data ?? []).map(({ project: p }) => ({ value: p.id, label: p.name, icon: PROJECT_ICON }))} onChange={setProject} />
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
                <Select value={status} options={START_STATUSES.map((s) => ({ ...s, icon: TASK_STATUS_ICON[s.value] }))} onChange={setStatus} />
              </Field>
              <Field label="Priority">
                <Select value={priority} options={enumOptions(PRIORITIES, PRIORITY_LABEL, PRIORITY_ICON)} onChange={setPriority} />
              </Field>
              <Field label="Due date" error={fieldError(act.error, 'dueDate')}>
                <DatePicker value={dueDate} onChange={setDueDate} />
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
    </ProjectColorProvider>
  );
}
