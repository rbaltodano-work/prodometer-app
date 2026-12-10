// Three tasks from this project's board, beside the About block. Overdue tasks come first
// (the most overdue at the top), then blocked ones, then the rest of the to-do list by due
// date, with undated tasks last. Done tasks and the backlog are not shown, unless a backlog
// task is overdue.

import { useMemo } from 'react';
import { useLoad } from '../../app/client';
import { setQuery, useRoute } from '../../app/router';
import type { Id, Task } from '../../domain/types';
import { ErrorNote, Loading } from '../../ui/components';
import { dueLabel } from '../../ui/format';
import { Ticker } from '../../ui/Ticker';
import { TaskCardFace } from '../tasks/TaskCard';

export const UP_NEXT_COUNT = 3;

/** Lower sorts first. */
function urgency(task: Task, now: number): number {
  if (task.dueDate !== null && dueLabel(task.dueDate, now).overdue) return 0;
  if (task.isBlocked) return 1;
  return 2;
}

/** The tasks to show, in order. Pure, so the order can be tested without a screen. */
export function upNext(tasks: Task[], now: number = Date.now()): Task[] {
  return tasks
    .filter((task) => {
      if (task.status === 'done') return false;
      const overdue = task.dueDate !== null && dueLabel(task.dueDate, now).overdue;
      return overdue || task.status !== 'backlog';
    })
    .map((task, index) => ({ task, index, rank: urgency(task, now) }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      const x = a.task.dueDate;
      const y = b.task.dueDate;
      if (x !== null && y !== null && x !== y) return x.localeCompare(y);
      if (x === null && y !== null) return 1;
      if (x !== null && y === null) return -1;
      // A stable order: tasks tied on everything keep their board order.
      return a.index - b.index;
    })
    .slice(0, UP_NEXT_COUNT)
    .map(({ task }) => task);
}

export function ProjectUpNext({ projectId }: { projectId: Id }) {
  const route = useRoute();
  const tasks = useLoad(['tasks', 'project', projectId], (c) => c.listTasks({ projectId }));
  const shown = useMemo(() => upNext(tasks.data ?? []), [tasks.data]);

  return (
    // The same column as on the Tasks tab, so it reads as one of the board's columns.
    <section className="column" aria-label="Up next" title="Overdue tasks first, then blocked ones, then your to-do list by due date.">
      <div className="column-header">
        Up next
        <span className="count"><Ticker value={shown.length} /></span>
      </div>
      {tasks.isPending ? <Loading what="tasks" /> : null}
      <ErrorNote error={tasks.error} />
      <ul className="column-cards">
        {shown.map((task) => (
          <li key={task.id} className="card card-still">
            <TaskCardFace task={task} projectName={null} onOpen={() => setQuery(route, { task: task.id })} />
          </li>
        ))}
        {tasks.data && shown.length === 0 ? <li className="column-empty">Nothing here.</li> : null}
      </ul>
    </section>
  );
}
