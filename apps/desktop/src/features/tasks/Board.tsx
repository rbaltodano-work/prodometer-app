// The Kanban board. Used for one project and for the whole workspace.
//
// Two ways to move a card, which do the same thing through the same call:
//   - drag it with a pointer;
//   - the "Move" menu on each card, which works from the keyboard and with a screen reader.
//
// "Blocked" is a flag on a card, not a column: a blocked task stays where it is.

import { DndContext, DragOverlay, PointerSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from '@dnd-kit/core';
import { useMemo, useState } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href, setQuery, useRoute } from '../../app/router';
import { PRIORITIES, TASK_STATUSES, type Id, type Priority, type Task, type TaskStatus } from '../../domain/types';
import type { TaskPlacement } from '../../services/client';
import { ErrorNote, Loading, TaskBadges, assigneeLabel } from '../../ui/components';
import { PRIORITY_LABEL, TASK_STATUS_LABEL } from '../../ui/format';

type AssigneeFilter = 'anyone' | 'me' | 'agents' | 'unassigned';

/** Prefer the card under the pointer; fall back to the column, then to overlap. */
const collisions: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const card = hits.find((hit) => String(hit.id).startsWith('card:'));
  if (card) return [card];
  return hits.length > 0 ? hits : rectIntersection(args);
};

/** Placement that puts a task at `index` in a column that does not include it. */
function placeAt(status: TaskStatus, column: Task[], index: number): TaskPlacement {
  return { status, aboveTaskId: column[index - 1]?.id ?? null, belowTaskId: column[index]?.id ?? null };
}

export function Board({ projectId }: { projectId?: Id }) {
  const route = useRoute();
  const act = useAct();
  const tasks = useLoad(['tasks', projectId ?? 'all'], (c) => c.listTasks(projectId ? { projectId, includeArchivedProjects: true } : {}));
  const projects = useLoad(['projects', 'active'], (c) => c.listProjects());

  const [search, setSearch] = useState('');
  const [project, setProject] = useState<Id | ''>('');
  const [priority, setPriority] = useState<Priority | ''>('');
  const [assignee, setAssignee] = useState<AssigneeFilter>('anyone');
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [dragging, setDragging] = useState<Id | null>(null);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const projectNames = useMemo(() => new Map((projects.data ?? []).map(({ project: p }) => [p.id, p.name])), [projects.data]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (tasks.data ?? []).filter((task) => {
      if (project && task.projectId !== project) return false;
      if (priority && task.priority !== priority) return false;
      if (blockedOnly && !task.isBlocked) return false;
      if (assignee === 'me' && task.assignee?.kind !== 'human') return false;
      if (assignee === 'agents' && task.assignee?.kind !== 'agent') return false;
      if (assignee === 'unassigned' && task.assignee !== null) return false;
      if (needle && !`${task.displayId} ${task.title}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [tasks.data, search, project, priority, assignee, blockedOnly]);

  const columns = useMemo(() => {
    const map = new Map<TaskStatus, Task[]>(TASK_STATUSES.map((status) => [status, []]));
    for (const task of visible) map.get(task.status)?.push(task);
    return map;
  }, [visible]);

  const filtered = visible.length !== (tasks.data?.length ?? 0);

  function move(task: Task, placement: TaskPlacement) {
    void act.run((c) => c.moveTask(task.id, placement));
  }

  function moveByMenu(task: Task, choice: string) {
    const column = (columns.get(task.status) ?? []).filter((t) => t.id !== task.id);
    const index = (columns.get(task.status) ?? []).findIndex((t) => t.id === task.id);
    if (choice === 'up') move(task, placeAt(task.status, column, Math.max(0, index - 1)));
    else if (choice === 'down') move(task, placeAt(task.status, column, Math.min(column.length, index + 1)));
    else if (choice !== task.status) move(task, { status: choice as TaskStatus });
  }

  function onDragEnd(event: DragEndEvent) {
    setDragging(null);
    const task = visible.find((t) => t.id === event.active.id);
    const over = event.over ? String(event.over.id) : null;
    if (!task || !over) return;
    if (over.startsWith('col:')) {
      const status = over.slice(4) as TaskStatus;
      const column = (columns.get(status) ?? []).filter((t) => t.id !== task.id);
      // Dropping on the empty part of its own column moves it to the end.
      move(task, placeAt(status, column, column.length));
    } else if (over.startsWith('card:')) {
      const target = visible.find((t) => t.id === over.slice(5));
      if (!target || target.id === task.id) return;
      const column = (columns.get(target.status) ?? []).filter((t) => t.id !== task.id);
      move(task, placeAt(target.status, column, column.findIndex((t) => t.id === target.id)));
    }
  }

  if (tasks.isPending) return <Loading what="tasks" />;
  if (tasks.error) return <ErrorNote error={tasks.error} />;

  const draggedTask = dragging ? visible.find((t) => t.id === dragging) : undefined;

  return (
    <div>
      <div className="toolbar" role="search" aria-label="Filter tasks">
        <input className="input" type="search" placeholder="Find a task" aria-label="Find a task" value={search} onChange={(e) => setSearch(e.target.value)} />
        {projectId ? null : (
          <select className="select" aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">All projects</option>
            {(projects.data ?? []).map(({ project: p }) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <select className="select" aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority | '')}>
          <option value="">Any priority</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
        <select className="select" aria-label="Assignee" value={assignee} onChange={(e) => setAssignee(e.target.value as AssigneeFilter)}>
          <option value="anyone">Anyone</option>
          <option value="me">Assigned to you</option>
          <option value="agents">Assigned to an agent</option>
          <option value="unassigned">Unassigned</option>
        </select>
        <label className="check">
          <input type="checkbox" checked={blockedOnly} onChange={(e) => setBlockedOnly(e.target.checked)} />
          Blocked only
        </label>
        <span className="spacer" />
        {filtered ? (
          <span className="faint">
            Showing {visible.length} of {tasks.data?.length ?? 0}
          </span>
        ) : null}
      </div>

      <ErrorNote error={act.error} />

      {tasks.data?.length === 0 ? (
        <div className="empty">
          No tasks yet.{' '}
          <a className="link" href={href(`/${route.segments.join('/')}`, { new: 'task', project: projectId })}>
            Create the first one
          </a>
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={collisions} onDragStart={(e) => setDragging(String(e.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={onDragEnd}>
          <div className="board">
            {TASK_STATUSES.map((status) => (
              <Column key={status} status={status} tasks={columns.get(status) ?? []}>
                {(columns.get(status) ?? []).map((task, index, list) => (
                  <Card
                    key={task.id}
                    task={task}
                    projectName={projectId ? null : (projectNames.get(task.projectId) ?? null)}
                    canMoveUp={index > 0}
                    canMoveDown={index < list.length - 1}
                    onOpen={() => setQuery(route, { task: task.id })}
                    onMove={(choice) => moveByMenu(task, choice)}
                  />
                ))}
              </Column>
            ))}
          </div>
          <DragOverlay>{draggedTask ? <CardFace task={draggedTask} projectName={null} overlay /> : null}</DragOverlay>
        </DndContext>
      )}
    </div>
  );
}

function Column({ status, tasks, children }: { status: TaskStatus; tasks: Task[]; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${status}` });
  return (
    <section className="column" ref={setNodeRef} data-over={isOver} aria-label={`${TASK_STATUS_LABEL[status]}, ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`}>
      <div className="column-header">
        {TASK_STATUS_LABEL[status]}
        <span className="count">{tasks.length}</span>
      </div>
      <ul className="column-cards">
        {children}
        {tasks.length === 0 ? <li className="column-empty">{status === 'done' ? 'Only you can move a task here.' : 'Nothing here.'}</li> : null}
      </ul>
    </section>
  );
}

interface CardProps {
  task: Task;
  projectName: string | null;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onOpen: () => void;
  onMove: (choice: string) => void;
}

function Card(props: CardProps) {
  const { task } = props;
  const drag = useDraggable({ id: task.id });
  const drop = useDroppable({ id: `card:${task.id}` });
  return (
    <li
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      className="card"
      data-dragging={drag.isDragging}
      data-over={drop.isOver && !drag.isDragging}
      {...drag.listeners}
    >
      <CardFace {...props} />
    </li>
  );
}

function CardFace({ task, projectName, canMoveUp, canMoveDown, onOpen, onMove, overlay }: Partial<CardProps> & Pick<CardProps, 'task' | 'projectName'> & { overlay?: boolean }) {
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
          <select
            className="select card-move"
            aria-label={`Move ${task.displayId}`}
            value=""
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => onMove(e.target.value)}
          >
            <option value="" disabled>
              Move
            </option>
            {TASK_STATUSES.filter((s) => s !== task.status).map((s) => (
              <option key={s} value={s}>
                To {TASK_STATUS_LABEL[s]}
              </option>
            ))}
            {canMoveUp ? <option value="up">Up one</option> : null}
            {canMoveDown ? <option value="down">Down one</option> : null}
          </select>
        ) : null}
      </div>
    </>
  );
  return overlay ? <div className="card card-overlay">{body}</div> : body;
}
