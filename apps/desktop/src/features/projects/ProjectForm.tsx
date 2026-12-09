import { useState, type FormEvent } from 'react';
import { useAct } from '../../app/client';
import { PRIORITIES, PROJECT_STATUSES, type Priority, type Project, type ProjectDetail, type ProjectStatus } from '../../domain/types';
import { Dialog, ErrorNote, Field, fieldError } from '../../ui/components';
import { PRIORITY_LABEL, PROJECT_STATUS_LABEL } from '../../ui/format';

/** A short identifier suggested from the name: "Parcel Atlas" gives "PA", "Atlas" gives "ATLAS". */
export function suggestKey(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const clean = (text: string) => text.replace(/^[0-9]+/, '').slice(0, 8);
  const initials = clean(words.length === 1 ? (words[0] ?? '') : words.map((w) => w[0]).join(''));
  // A key needs at least two characters; fall back to the words run together.
  return initials.length >= 2 ? initials : clean(words.join(''));
}

export function ProjectDialog({ project, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved?: (saved: ProjectDetail) => void }) {
  const act = useAct();
  const [name, setName] = useState(project?.name ?? '');
  const [key, setKey] = useState(project?.key ?? '');
  const [keyTouched, setKeyTouched] = useState(Boolean(project));
  const [description, setDescription] = useState(project?.description ?? '');
  const [businessPurpose, setBusinessPurpose] = useState(project?.businessPurpose ?? '');
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'planning');
  const [priority, setPriority] = useState<Priority>(project?.priority ?? 'medium');
  const [startDate, setStartDate] = useState(project?.startDate ?? '');
  const [targetDate, setTargetDate] = useState(project?.targetDate ?? '');

  const shownKey = keyTouched ? key : suggestKey(name);

  function submit(event: FormEvent) {
    event.preventDefault();
    const fields = { name, description, businessPurpose, status, priority, startDate: startDate || null, targetDate: targetDate || null };
    void act.run(
      (c) => (project ? c.updateProject(project.id, fields, project.version) : c.createProject({ ...fields, key: shownKey })),
      (saved) => (onSaved ? onSaved(saved) : onClose()),
    );
  }

  return (
    <Dialog title={project ? `Edit ${project.name}` : 'New project'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <div className="form-row">
          <Field label="Name" error={fieldError(act.error, 'name')}>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </Field>
          <Field label="Key" hint={project ? 'Fixed once tasks carry it.' : 'Starts every task number, as in ATLAS-12. 2 to 8 letters or digits.'} error={fieldError(act.error, 'key')}>
            <input
              className="input mono"
              value={shownKey}
              disabled={Boolean(project)}
              aria-invalid={fieldError(act.error, 'key') ? true : undefined}
              onChange={(e) => {
                setKey(e.target.value.toUpperCase());
                setKeyTouched(true);
              }}
            />
          </Field>
        </div>
        <Field label="One-line description">
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Why it exists" hint="The business purpose, in a sentence or two.">
          <textarea className="textarea" value={businessPurpose} onChange={(e) => setBusinessPurpose(e.target.value)} />
        </Field>
        <div className="form-row">
          <Field label="Status">
            <select className="select" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {PROJECT_STATUS_LABEL[s]}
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
          <Field label="Start" error={fieldError(act.error, 'startDate')}>
            <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Target" error={fieldError(act.error, 'targetDate')}>
            <input className="input" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          </Field>
        </div>
        {act.error?.code === 'conflict' && project ? (
          <div className="note note-attention" role="alert">
            This project changed while you were editing it. Close this and open it again to see the current values. Nothing was overwritten.
          </div>
        ) : (
          <ErrorNote error={act.error} fields={['name', 'key', 'startDate', 'targetDate']} />
        )}
        <div className="form-actions">
          <button className="button" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={act.busy}>
            {project ? 'Save' : 'Create project'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
