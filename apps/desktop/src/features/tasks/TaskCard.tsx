// The face of a task card: the same on the board, while it is carried, and on the Overview.
// Clicking the title opens the task; the "Move" menu changes its status from the keyboard.

import { TASK_STATUSES, type Task, type TaskStatus } from '../../domain/types';
import { TaskBadges, assigneeLabel } from '../../ui/components';
import { TASK_STATUS_LABEL } from '../../ui/format';
import { Select } from '../../ui/Select';
import { MOVE_DOWN_ICON, MOVE_UP_ICON, TASK_STATUS_ICON } from '../../ui/icons';

/** A choice from the Move menu: another status, or one place up or down in the column. */
export type MoveChoice = TaskStatus | 'up' | 'down';

export interface TaskCardProps {
  task: Task;
  projectName: string | null;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onOpen?: () => void;
  onMove?: (choice: MoveChoice) => void;
  /** Drawn as the card being carried in a drag. */
  overlay?: boolean;
}

export function TaskCardFace({ task, projectName, canMoveUp, canMoveDown, onOpen, onMove, overlay }: TaskCardProps) {
  const body = (
    <>
      <div className="card-top">
        <span>{task.displayId}</span>
        {projectName ? <span className="assignee">{projectName}</span> : null}
      </div>
      <button className="card-title" type="button" onClick={onOpen}>
        {task.title}
      </button>
      <div className="card-badges">
        <TaskBadges task={task} />
      </div>
      <div className="card-foot">
        <span className="assignee">{assigneeLabel(task)}</span>
        {onMove ? (
          <Select<MoveChoice>
            className="card-move"
            aria-label={`Move ${task.displayId}`}
            value=""
            placeholder="Move"
            options={[
              ...TASK_STATUSES.filter((s) => s !== task.status).map((s) => ({ value: s, label: `To ${TASK_STATUS_LABEL[s]}`, icon: TASK_STATUS_ICON[s] })),
              ...(canMoveUp ? [{ value: 'up' as const, label: 'Up one', icon: MOVE_UP_ICON }] : []),
              ...(canMoveDown ? [{ value: 'down' as const, label: 'Down one', icon: MOVE_DOWN_ICON }] : []),
            ]}
            onChange={onMove}
          />
        ) : null}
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
