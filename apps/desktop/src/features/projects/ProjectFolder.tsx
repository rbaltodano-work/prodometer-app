// A project's folder icon, in the project's colour, that opens the colour picker when clicked.
// Used on the project cards and at the top of a project's Overview. The picked colour shows
// at once; if saving fails the folder goes back to the saved colour and `act` holds the error.

import { useState } from 'react';
import type { Act } from '../../app/client';
import type { Project, ProjectColor } from '../../domain/types';
import { FolderColorPicker } from '../../ui/FolderColorPicker';

export function ProjectFolder({ project, act, className, iconClassName }: {
  project: Pick<Project, 'id' | 'name' | 'color'>;
  act: Act;
  className?: string;
  iconClassName?: string;
}) {
  const [picked, setPicked] = useState<ProjectColor | null>(null);

  function save(color: ProjectColor) {
    setPicked(color);
    // By the time run settles the reads have reloaded, so the saved colour is in `project`.
    void act.run((c) => c.updateProject(project.id, { color })).finally(() => setPicked(null));
  }

  return (
    <FolderColorPicker
      value={picked ?? project.color}
      onChange={save}
      projectName={project.name}
      className={className}
      iconClassName={iconClassName}
    />
  );
}
