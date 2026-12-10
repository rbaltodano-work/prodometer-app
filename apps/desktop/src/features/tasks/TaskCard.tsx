// The face of a task card: the same on the board, while it is carried, and on the Overview.
// Clicking the title opens the task, whose popup changes its column and its place in it from
// the keyboard. The icon at the top right is the task's priority; where the card is given
// `onPriority`, clicking the icon opens a menu that changes it.

import { PRIORITIES, type Priority, type Task } from '../../domain/types';
import { TaskBadges, assigneeLabel } from '../../ui/components';
import { PRIORITY_LABEL } from '../../ui/format';
import { PRIORITY_ICON, enumOptions } from '../../ui/icons';
import { Select } from '../../ui/Select';

const PRIORITY_OPTIONS = enumOptions(PRIORITIES, PRIORITY_LABEL, PRIORITY_ICON);

export interface TaskCardProps {
  task: Task;
  projectName: string | null;
  onOpen?: () => void;
  /** Lets the priority icon change the priority. Without it the icon only shows it. */
  onPriority?: (priority: Priority) => void;
  /** Drawn as the card being carried in a drag. */
  overlay?: boolean;
}

export function TaskCardFace({ task, projectName, onOpen, onPriority, overlay }: TaskCardProps) {
  const body = (
    <>
      <div className="card-top">
        <span>{task.displayId}</span>
        {projectName ? <span className="assignee">{projectName}</span> : null}
        <PriorityIcon task={task} onChange={overlay ? undefined : onPriority} />
      </div>
      <button className="card-title" type="button" onClick={onOpen}>
        {task.title}
      </button>
      <div className="card-badges">
        <TaskBadges task={task} withPriority={false} />
      </div>
      <div className="card-foot">
        <span className="assignee">{assigneeLabel(task)}</span>
      </div>
    </>
  );
  // The carried card tilts inside a frame that does not. dnd-kit measures this frame to aim
  // the drop; measuring the tilted card itself would aim it too far down and to the right.
  return overlay ? (
    <div className="card-overlay-frame">
      <div className="card card-overlay" inert>
        {body}
      </div>
    </div>
  ) : (
    body
  );
}

function PriorityIcon({ task, onChange }: { task: Task; onChange?: (priority: Priority) => void }) {
  const text = `${PRIORITY_LABEL[task.priority]} priority`;
  const className = `card-priority priority-${task.priority}`;
  if (onChange) {
    return (
      <Select<Priority>
        className={className}
        aria-label={`Priority of ${task.displayId}`}
        title={`${text}. Click to change it.`}
        iconOnly
        align="end"
        value={task.priority}
        options={PRIORITY_OPTIONS}
        onChange={onChange}
      />
    );
  }
  const Icon = PRIORITY_ICON[task.priority];
  return (
    <span className={className} role="img" aria-label={text} title={text}>
      <Icon className="select-icon" aria-hidden="true" />
    </span>
  );
}
