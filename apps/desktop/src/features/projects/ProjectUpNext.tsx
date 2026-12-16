import { useEffect, useState } from 'react';
import { useLoad } from '../../app/client';
import { href, setQuery, useRoute } from '../../app/router';
import type { Id, Task } from '../../domain/types';
import { plural, todayIso } from '../../ui/format';
import { Ticker } from '../../ui/Ticker';
import { TaskCardFace } from '../tasks/TaskCard';

const UP_NEXT_COUNT = 3;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Dates have no time. Include today and any local date that begins within the next 24 hours. */
export function upNext(tasks: Task[], now: number = Date.now()): Task[] {
  const today = todayIso(now);
  const cutoff = todayIso(now + DAY);
  return tasks
    .flatMap((task) => {
      if (task.status === 'done') return [];
      const due = task.dueDate;
      if (due !== null && due < today) return [{ task, rank: 0 }];
      if (task.isBlocked) return [{ task, rank: 1 }];
      if (due !== null && due <= cutoff) return [{ task, rank: 2 }];
      return [];
    })
    .sort((a, b) => a.rank - b.rank || (a.task.dueDate ?? '9999-12-31').localeCompare(b.task.dueDate ?? '9999-12-31'))
    .slice(0, UP_NEXT_COUNT)
    .map(({ task }) => task);
}

export function ProjectUpNext({ projectId }: { projectId: Id }) {
  const route = useRoute();
  const tasks = useLoad(['tasks', 'project', projectId], (c) => c.listTasks({ projectId }));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE);
    return () => window.clearInterval(timer);
  }, []);
  const shown = upNext(tasks.data ?? [], now);

  if (shown.length === 0) return null;

  return (
    <section className="column" aria-label={`My Tasks, ${plural(shown.length, 'task')}`}>
      <div className="column-header">
        <h2 className="widget-title">
          <a className="overview-module-link" href={href(`/projects/${projectId}/tasks`)}>My Tasks</a>
        </h2>
        <span className="count"><Ticker value={shown.length} /></span>
      </div>
      <ul className="column-cards">
        {shown.map((task) => (
          <li key={task.id} className="card card-still">
            <TaskCardFace task={task} projectName={null} onOpen={() => setQuery(route, { task: task.id })} />
          </li>
        ))}
      </ul>
    </section>
  );
}
