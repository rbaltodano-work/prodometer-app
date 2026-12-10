// The top of a project's Overview: its folder icon, its name and what it is for. Clicking the
// folder picks its colour (ProjectFolder). The name and the purpose are fields drawn as plain
// text, like the name in the Overview greeting: click and type, Enter saves, leaving the
// field saves, Escape puts the text back. An empty name is never saved.

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useAct } from '../../app/client';
import type { Project } from '../../domain/types';
import { ErrorNote } from '../../ui/components';
import { ProjectFolder } from './ProjectFolder';

type Field = 'name' | 'purpose';

/** A text field that looks like text. `draft` is null while the field is not being edited. */
function InlineText({ multiline, className, label, hint, placeholder, saved, onSave }: {
  multiline?: boolean;
  className: string;
  label: string;
  hint: string;
  placeholder: string;
  saved: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const value = draft ?? saved;

  function onKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelled.current = true;
      event.currentTarget.blur();
    }
  }

  const shared = {
    className,
    'aria-label': label,
    title: hint,
    placeholder,
    value,
    spellCheck: false,
    onFocus: () => setDraft(saved),
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onKeyDown,
    onBlur: () => {
      if (!cancelled.current && draft !== null && draft.trim() !== saved) onSave(draft);
      cancelled.current = false;
      setDraft(null);
    },
  };

  return multiline ? <textarea {...shared} rows={1} /> : <input {...shared} autoComplete="off" />;
}

/** `children` is shown under the purpose: the project's facts (key, priority, dates, counts). */
export function ProjectAbout({ project, children }: { project: Project; children?: ReactNode }) {
  const act = useAct();
  const save = (field: Field) => (value: string) => {
    const text = value.trim();
    // A project cannot lose its name; the field goes back to the saved one.
    if (field === 'name' && text === '') return;
    void act.run((c) => c.updateProject(project.id, field === 'name' ? { name: text } : { businessPurpose: text }));
  };

  return (
    <section className="project-about" aria-label="About">
      <ProjectFolder project={project} act={act} iconClassName="project-about-icon" />
      <h1 className="project-about-name-heading">
        <InlineText
          className="inline-text project-about-name"
          label="Project name"
          hint="Project name: click to change it"
          placeholder="Project name"
          saved={project.name}
          onSave={save('name')}
        />
      </h1>
      <InlineText
        multiline
        className="inline-text project-about-purpose"
        label="Purpose"
        hint="Purpose: click to change it"
        placeholder="What is this project for?"
        saved={project.businessPurpose}
        onSave={save('purpose')}
      />
      <ErrorNote error={act.error} />
      {children ? <div className="project-about-facts">{children}</div> : null}
    </section>
  );
}
