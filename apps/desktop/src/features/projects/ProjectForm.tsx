import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { useStageOrder } from '../../app/stageOrder';
import { PRIORITIES, PROJECT_COLORS, type Priority, type Project, type ProjectColor, type ProjectDetail, type ProjectStatus } from '../../domain/types';
import { Dialog, ErrorNote, Field, fieldError } from '../../ui/components';
import { PRIORITY_LABEL, PROJECT_STATUS_LABEL } from '../../ui/format';
import { Select } from '../../ui/Select';
import { PRIORITY_ICON, PROJECT_STATUS_ICON, enumOptions } from '../../ui/icons';
import { DateRangePicker } from '../../ui/DatePicker';
import { FolderColorPicker } from '../../ui/FolderColorPicker';

/** A short identifier suggested from the name: "Parcel Atlas" gives "PA", "Atlas" gives "ATLAS". */
export function suggestKey(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const clean = (text: string) => text.replace(/^[0-9]+/, '').slice(0, 8);
  const initials = clean(words.length === 1 ? (words[0] ?? '') : words.map((w) => w[0]).join(''));
  // A key needs at least two characters; fall back to the words run together.
  return initials.length >= 2 ? initials : clean(words.join(''));
}

/**
 * A folder colour no project has yet, chosen at random, so a new project stands apart; any
 * colour at random when every one is taken. `random` is a number in [0, 1), as from Math.random().
 */
export function unusedColor(taken: readonly ProjectColor[], random: number): ProjectColor {
  const free = PROJECT_COLORS.filter((color) => !taken.includes(color));
  const from = free.length > 0 ? free : PROJECT_COLORS;
  return from[Math.min(Math.floor(random * from.length), from.length - 1)] ?? 'blue';
}

export function ProjectDialog({ project, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved?: (saved: ProjectDetail) => void }) {
  const act = useAct();
  // The status drop-down lists the stages in the order the person has them on the Projects page.
  const workspaces = useLoad(['workspaces'], (c) => c.listWorkspaces());
  const [stageOrder] = useStageOrder(workspaces.data?.activeId);
  const [name, setName] = useState(project?.name ?? '');
  const [key, setKey] = useState(project?.key ?? '');
  const [keyTouched, setKeyTouched] = useState(Boolean(project));
  const [description, setDescription] = useState(project?.description ?? '');
  const [businessPurpose, setBusinessPurpose] = useState(project?.businessPurpose ?? '');
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'planning');
  const [priority, setPriority] = useState<Priority>(project?.priority ?? 'medium');
  const [startDate, setStartDate] = useState(project?.startDate ?? '');
  const [targetDate, setTargetDate] = useState(project?.targetDate ?? '');
  // A new project's folder colour: the one picked, or else a random one no listed project has.
  // The same read as the sidebar's, so the list is usually loaded before the dialog opens. The
  // roll is made once per dialog, so the colour holds still while the person types.
  const projects = useLoad(['projects', 'sidebar'], (c) => c.listProjects(), { enabled: !project });
  const [roll] = useState(() => Math.random());
  const [pickedColor, setPickedColor] = useState<ProjectColor | null>(null);
  const color = pickedColor ?? unusedColor((projects.data ?? []).map((p) => p.project.color), roll);

  const shownKey = keyTouched ? key : suggestKey(name);

  function submit(event: FormEvent) {
    event.preventDefault();
    const fields = { name, description, businessPurpose, status, priority, startDate: startDate || null, targetDate: targetDate || null };
    void act.run(
      (c) => (project ? c.updateProject(project.id, fields, project.version) : c.createProject({ ...fields, key: shownKey, color })),
      (saved) => (onSaved ? onSaved(saved) : onClose()),
    );
  }

  return (
    <Dialog title={project ? `Edit ${project.name}` : 'New project'} onClose={onClose} className={project ? undefined : 'dialog-new-project'}>
      {/* A new project arrives as a folder that closes over a sheet rising into it (app.css,
          "New project dialog"). Clicking the folder picks its colour. */}
      {project ? null : (
        <FolderColorPicker
          value={color}
          onChange={setPickedColor}
          projectName={name.trim() || 'the new project'}
          className="new-project-folder"
          iconClassName="new-project-folder-icon"
        />
      )}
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
            <Select value={status} options={enumOptions(stageOrder, PROJECT_STATUS_LABEL, PROJECT_STATUS_ICON)} onChange={setStatus} />
          </Field>
          <Field label="Priority">
            <Select value={priority} options={enumOptions(PRIORITIES, PRIORITY_LABEL, PRIORITY_ICON)} onChange={setPriority} />
          </Field>
          <Field label="Start and target" error={fieldError(act.error, 'startDate') ?? fieldError(act.error, 'targetDate')}>
            <DateRangePicker
              openEnded
              start={startDate}
              end={targetDate}
              onChange={(range) => {
                setStartDate(range.start);
                setTargetDate(range.end);
              }}
            />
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
