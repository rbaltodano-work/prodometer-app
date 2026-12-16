// The Kanban board. Used for one project and for the whole workspace.
//
// Two ways to move a card, which do the same thing through the same call:
//   - drag it with a pointer;
//   - open it: the task popup's Column field and its "Move up" / "Move down" buttons work
//     from the keyboard and with a screen reader.
//
// "Blocked" is a flag on a card, not a column: a blocked task stays where it is.

import { DndContext, DragOverlay, PointerSensor, defaultDropAnimation, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragMoveEvent, type DragStartEvent, type DropAnimation } from '@dnd-kit/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href, setQuery, useRoute } from '../../app/router';
import { PRIORITIES, TASK_STATUSES, type Id, type Priority, type Task, type TaskStatus } from '../../domain/types';
import type { TaskPlacement } from '../../services/client';
import { ErrorNote, Loading } from '../../ui/components';
import { PRIORITY_LABEL, TASK_STATUS_LABEL } from '../../ui/format';
import { confettiFrom } from '../../ui/confetti';
import { Select, type SelectOption } from '../../ui/Select';
import { Ticker } from '../../ui/Ticker';
import { ACTOR_ICON, ALL_ICON, BOARD_BACKGROUND_ICON, BOARD_SCENE_ICON, GARDEN_VARIANT_ICON, PRIORITY_ICON, PROJECT_ICON, UNASSIGNED_ICON, enumOptions } from '../../ui/icons';
import { BOARD_SCENES, GARDEN_VARIANTS, GRADIENT_PALETTES, WORKSPACE_BOARD, useBoardBackground, useCustomColors, type BoardBackground, type BoardBackgroundKind, type BoardScene, type GardenVariant, type GradientPalette } from '../../app/boardBackground';
import { Plus } from 'lucide-react';
import { GradientColors } from './GradientColors';
import { TaskCardFace, type TaskCardProps } from './TaskCard';
import { startStatusOf } from './TaskForm';

type AssigneeFilter = 'anyone' | 'me' | 'agents' | 'unassigned';

const BACKGROUND_LABEL: Record<BoardBackgroundKind, string> = { off: 'No background', ascii: 'ASCII background', dots: 'Dot background', gradient: 'Gradient background', garden: 'Garden background', scene: 'Scene background' };
const GRADIENT_PALETTE_LABEL: Record<GradientPalette, string> = { dawn: 'Dawn', lagoon: 'Lagoon', daisy: 'Daisy', bloom: 'Bloom', custom: 'Custom' };
const SCENE_LABEL: Record<BoardScene, string> = { underwater: 'Underwater', terrarium: 'Terrarium', winter: 'Winter window', print: 'Risograph print', pressed: 'Pressed flowers' };
const GARDEN_VARIANT_LABEL: Record<GardenVariant, string> = { dynamic: 'Dynamic: follows the time of day', clear: 'Clear sky', golden: 'Golden hour', sunny: 'Midday sun', autumn: 'Autumn', rainy: 'Rain', midnight: 'Midnight' };

/**
 * The background menu: the gradient's colors, the garden's weathers and the scenes sit in submenus. Each
 * palette shows as a swatch of its own color tokens, so it previews what it draws, in either
 * theme. Custom shows the board's own colors; while it is the choice its swatch widens into a
 * capsule and the colors are edited in a panel under it, in the menu.
 */
const backgroundOptions = (custom: readonly string[], setCustom: (colors: readonly string[]) => void): SelectOption<BoardBackground>[] => [
  ...enumOptions(['off', 'ascii', 'dots'] as const, BACKGROUND_LABEL, BOARD_BACKGROUND_ICON),
  {
    value: 'gradient:dawn',
    label: BACKGROUND_LABEL.gradient,
    icon: BOARD_BACKGROUND_ICON.gradient,
    submenu: GRADIENT_PALETTES.map((palette) =>
      palette === 'custom'
        ? {
            value: 'gradient:custom' as const,
            label: GRADIENT_PALETTE_LABEL.custom,
            swatch: `linear-gradient(90deg, ${custom.join(', ')})`,
            panel: <GradientColors colors={custom} onChange={setCustom} />,
            panelLabel: 'Custom gradient colors',
          }
        : { value: `gradient:${palette}` as const, label: GRADIENT_PALETTE_LABEL[palette], swatch: `linear-gradient(135deg, var(--ambient-gradient-${palette}))` },
    ),
  },
  {
    value: 'garden:golden',
    label: BACKGROUND_LABEL.garden,
    icon: BOARD_BACKGROUND_ICON.garden,
    submenu: GARDEN_VARIANTS.map((variant) => ({ value: `garden:${variant}` as const, label: GARDEN_VARIANT_LABEL[variant], icon: GARDEN_VARIANT_ICON[variant] })),
  },
  {
    value: 'scene:underwater',
    label: BACKGROUND_LABEL.scene,
    icon: BOARD_BACKGROUND_ICON.scene,
    submenu: BOARD_SCENES.map((scene) => ({ value: `scene:${scene}` as const, label: SCENE_LABEL[scene], icon: BOARD_SCENE_ICON[scene] })),
  },
];

/** Prefer the card under the pointer; fall back to the column, then to overlap. */
const collisions: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const card = hits.find((hit) => String(hit.id).startsWith('card:'));
  if (card) return [card];
  return hits.length > 0 ? hits : rectIntersection(args);
};

interface Motion {
  duration: number;
  easing: string;
}

/** The app's curve and the board's drag duration, from the style tokens. */
function readMotion(): Motion {
  const style = getComputedStyle(document.documentElement);
  const duration = Number.parseFloat(style.getPropertyValue('--duration-drag'));
  const easing = style.getPropertyValue('--ease').trim();
  return { duration: Number.isFinite(duration) ? duration : 240, easing: easing || 'ease' };
}

/**
 * The lifted card tilts while it is carried (see `.card-overlay` in app.css). On release it
 * glides into place and straightens on the same curve and in the same time as the cards
 * moving around it (`--duration-drag`, quicker than the app's other movement).
 */
function makeDropAnimation(motion: Motion): DropAnimation {
  return {
    ...defaultDropAnimation,
    duration: motion.duration,
    easing: motion.easing,
    sideEffects(params) {
      params.dragOverlay.node.dataset.dropping = 'true';
      return defaultDropAnimation.sideEffects?.(params);
    },
  };
}

/**
 * Glides every card and column from where it was drawn before a drop (`before`) to where
 * the drop put it, so nothing jumps. The dropped card itself is left to the drop animation.
 */
function glide(board: HTMLElement, before: Map<string, DOMRect>, skip: string, motion: Motion) {
  if (motion.duration <= 0) return;
  for (const el of board.querySelectorAll<HTMLElement>('[data-flip]')) {
    const key = el.dataset.flip ?? '';
    const first = before.get(key);
    if (!first || key === skip || typeof el.animate !== 'function') continue;
    const last = el.getBoundingClientRect();
    const options = { duration: motion.duration, easing: motion.easing };
    if (key.startsWith('col:')) {
      if (first.height !== last.height) el.animate([{ height: `${first.height}px` }, { height: `${last.height}px` }], options);
    } else {
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (dx !== 0 || dy !== 0) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], options);
    }
  }
}

/**
 * Where a dragged card would land: in `status`, directly above `beforeId`, or at the end
 * of the column when `beforeId` is null. While dragging, the board opens a gap there and
 * draws a line in it; the cards below slide down to make room.
 */
interface Slot {
  status: TaskStatus;
  beforeId: Id | null;
}

/** Places `task` in `columns` at `slot`, for showing a move before the backend confirms it. */
function withMove(columns: Map<TaskStatus, Task[]>, task: Task, slot: Slot): Map<TaskStatus, Task[]> {
  const next = new Map([...columns].map(([status, list]) => [status, list.filter((t) => t.id !== task.id)]));
  const target = next.get(slot.status) ?? [];
  const index = slot.beforeId ? target.findIndex((t) => t.id === slot.beforeId) : -1;
  target.splice(index < 0 ? target.length : index, 0, { ...task, status: slot.status });
  return next;
}

/** Placement that puts a task at `index` in a column that does not include it. */
function placeAt(status: TaskStatus, column: Task[], index: number): TaskPlacement {
  return { status, aboveTaskId: column[index - 1]?.id ?? null, belowTaskId: column[index]?.id ?? null };
}

/**
 * `onCarrying` hears true when a card is picked up and false once its drop has glided into
 * place (or the drag was cancelled), so a page can hold still its own motion meanwhile.
 */
export function Board({ projectId, onCarrying }: { projectId?: Id; onCarrying?: (carrying: boolean) => void }) {
  const route = useRoute();
  const act = useAct();
  const tasks = useLoad(['tasks', projectId ?? 'all'], (c) => c.listTasks(projectId ? { projectId, includeArchivedProjects: true } : {}));
  const projects = useLoad(['projects', 'active'], (c) => c.listProjects());

  const [search, setSearch] = useState('');
  const [project, setProject] = useState<Id | ''>('');
  const [priority, setPriority] = useState<Priority | ''>('');
  const [assignee, setAssignee] = useState<AssigneeFilter>('anyone');
  const [blockedOnly, setBlockedOnly] = useState(false);
  // Drawn by the page around the board (AmbientArea), which reads the same choice.
  const [background, setBackground] = useBoardBackground(projectId ?? WORKSPACE_BOARD);
  const [customColors, setCustomColors] = useCustomColors(projectId ?? WORKSPACE_BOARD);
  const backgrounds = useMemo(() => backgroundOptions(customColors, setCustomColors), [customColors, setCustomColors]);
  const [dragging, setDragging] = useState<Id | null>(null);
  const [dragHeight, setDragHeight] = useState(0);
  const [slot, setSlot] = useState<Slot | null>(null);
  const slotRef = useRef<Slot | null>(null);
  // A dropped move, shown in place until the backend has saved it and the list reloads.
  const [pending, setPending] = useState<(Slot & { task: Task }) | null>(null);
  // True from a drop until the next drag: CSS transitions stop and `glide` moves things instead.
  const [settled, setSettled] = useState(false);
  // From picking a card up until its drop has glided into place, the board moves its own
  // cards (`glide` and the slot styles), and the app-wide layout motion keeps out of it.
  const [ownMotion, setOwnMotion] = useState(false);
  const ownMotionTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(ownMotionTimer.current), []);
  const boardRef = useRef<HTMLDivElement>(null);
  // Where every card and column was drawn at the moment of a drop, and which card dropped.
  const beforeDrop = useRef<{ rects: Map<string, DOMRect>; dropped: string } | null>(null);
  const motion = readMotion();
  const dropAnimation = useMemo(() => makeDropAnimation(motion), [motion.duration, motion.easing]);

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
    return pending ? withMove(map, pending.task, pending) : map;
  }, [visible, pending]);

  const filtered = visible.length !== (tasks.data?.length ?? 0);

  // Runs after the drop has been drawn in its new arrangement, before the screen updates.
  useLayoutEffect(() => {
    const snapshot = beforeDrop.current;
    beforeDrop.current = null;
    if (snapshot && boardRef.current) glide(boardRef.current, snapshot.rects, snapshot.dropped, readMotion());
  }, [columns]);

  function rememberPositions(dropped: Id) {
    const rects = new Map<string, DOMRect>();
    for (const el of boardRef.current?.querySelectorAll<HTMLElement>('[data-flip]') ?? []) {
      rects.set(el.dataset.flip ?? '', el.getBoundingClientRect());
    }
    beforeDrop.current = { rects, dropped: `card:${dropped}` };
  }

  /** Confetti from a card that has just been moved into Done, once its move has settled. */
  function celebrate(task: Task, saved: boolean) {
    if (!saved || task.status === 'done') return;
    // Drawn between the cards and their columns: behind every card, in front of the rest.
    window.setTimeout(
      () =>
        confettiFrom(boardRef.current?.querySelector(`[data-flip="card:${task.id}"]`) ?? null, {
          behind: () => [...(boardRef.current?.querySelectorAll('.card') ?? [])],
          within: () => boardRef.current,
        }),
      motion.duration,
    );
  }

  /** The slot under the pointer, or null when dropping here would leave the card where it is. */
  function slotFor(event: DragMoveEvent): Slot | null {
    const task = visible.find((t) => t.id === event.active.id);
    const over = event.over ? String(event.over.id) : null;
    if (!task || !over) return null;
    let found: Slot;
    if (over.startsWith('col:')) {
      // The empty part of a column: the end of it.
      found = { status: over.slice(4) as TaskStatus, beforeId: null };
    } else {
      const target = visible.find((t) => t.id === over.slice(5));
      if (!target || target.id === task.id) return null;
      const column = (columns.get(target.status) ?? []).filter((t) => t.id !== task.id);
      const index = column.findIndex((t) => t.id === target.id);
      // Over the lower half of a card means below it.
      const start = event.activatorEvent as PointerEvent;
      const pointerY = start.clientY + event.delta.y;
      const rect = event.over!.rect;
      const below = pointerY > rect.top + rect.height / 2;
      found = { status: target.status, beforeId: below ? (column[index + 1]?.id ?? null) : target.id };
    }
    if (found.status === task.status) {
      const own = columns.get(task.status) ?? [];
      const after = own[own.findIndex((t) => t.id === task.id) + 1]?.id ?? null;
      if (after === found.beforeId) return null;
    }
    return found;
  }

  function updateSlot(next: Slot | null) {
    const current = slotRef.current;
    if (current?.status === next?.status && current?.beforeId === next?.beforeId) return;
    slotRef.current = next;
    setSlot(next);
  }

  function onDragStart(event: DragStartEvent) {
    window.clearTimeout(ownMotionTimer.current);
    setOwnMotion(true);
    onCarrying?.(true);
    setDragging(String(event.active.id));
    setDragHeight(event.active.rect.current.initial?.height ?? 0);
    setSettled(false);
  }

  function endDrag() {
    setDragging(null);
    updateSlot(null);
    // A little longer than the drop animation and the glide, which share one duration.
    ownMotionTimer.current = window.setTimeout(() => {
      setOwnMotion(false);
      onCarrying?.(false);
    }, motion.duration + 100);
  }

  function onDragEnd(event: DragEndEvent) {
    const target = slotRef.current;
    const task = visible.find((t) => t.id === event.active.id);
    endDrag();
    setSettled(true);
    if (!task || !target) return;
    rememberPositions(task.id);
    const column = (columns.get(target.status) ?? []).filter((t) => t.id !== task.id);
    const index = target.beforeId ? column.findIndex((t) => t.id === target.beforeId) : column.length;
    // Show the card in its new place at once, so it lands there, then save the move.
    setPending({ ...target, task });
    void act
      .run((c) => c.moveTask(task.id, placeAt(target.status, column, index)))
      .then((saved) => {
        if (target.status === 'done') celebrate(task, saved);
      })
      .finally(() => setPending(null));
  }

  if (tasks.isPending) return <Loading what="tasks" />;
  if (tasks.error) return <ErrorNote error={tasks.error} />;

  const draggedTask = dragging ? visible.find((t) => t.id === dragging) : undefined;

  return (
    <div data-layout={ownMotion ? 'none' : undefined}>
      <div className="toolbar" role="search" aria-label="Filter tasks">
        <input className="input" type="search" placeholder="Find a task" aria-label="Find a task" value={search} onChange={(e) => setSearch(e.target.value)} />
        {projectId ? null : (
          <Select
            aria-label="Project"
            value={project}
            options={[{ value: '', label: 'All projects', icon: ALL_ICON }, ...(projects.data ?? []).map(({ project: p }) => ({ value: p.id, label: p.name, icon: PROJECT_ICON }))]}
            onChange={setProject}
          />
        )}
        <Select<Priority | ''>
          aria-label="Priority"
          value={priority}
          options={[{ value: '', label: 'Any priority', icon: ALL_ICON }, ...enumOptions(PRIORITIES, PRIORITY_LABEL, PRIORITY_ICON)]}
          onChange={setPriority}
        />
        <Select<AssigneeFilter>
          aria-label="Assignee"
          value={assignee}
          options={[
            { value: 'anyone', label: 'Anyone', icon: ALL_ICON },
            { value: 'me', label: 'Assigned to you', icon: ACTOR_ICON.human },
            { value: 'agents', label: 'Assigned to an agent', icon: ACTOR_ICON.agent },
            { value: 'unassigned', label: 'Unassigned', icon: UNASSIGNED_ICON },
          ]}
          onChange={setAssignee}
        />
        <label className="check">
          <input type="checkbox" checked={blockedOnly} onChange={(e) => setBlockedOnly(e.target.checked)} />
          Blocked only
        </label>
        <span className="spacer" />
        {filtered ? (
          <span className="faint">
            Showing <Ticker value={visible.length} /> of <Ticker value={tasks.data?.length ?? 0} />
          </span>
        ) : null}
        <Select<BoardBackground>
          aria-label={projectId ? 'Background for this project’s board' : 'Background for this board'}
          value={background}
          options={backgrounds}
          onChange={setBackground}
        />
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
        <DndContext
          sensors={sensors}
          collisionDetection={collisions}
          onDragStart={onDragStart}
          onDragMove={(e) => updateSlot(slotFor(e))}
          onDragCancel={() => {
            endDrag();
            setSettled(true);
          }}
          onDragEnd={onDragEnd}
        >
          <div className="board" ref={boardRef} data-settled={settled} style={{ '--drag-height': `${dragHeight}px` } as CSSProperties}>
            {TASK_STATUSES.map((status) => {
              const list = columns.get(status) ?? [];
              const here = slot?.status === status ? slot : null;
              // Cards from the slot down slide out of the way.
              const shiftFrom = here?.beforeId ? list.findIndex((t) => t.id === here.beforeId) : list.length;
              return (
                <Column
                  key={status}
                  status={status}
                  tasks={list}
                  slotAtEnd={here !== null && here.beforeId === null}
                  onAdd={startStatusOf(status) ? () => setQuery(route, { new: 'task', status, project: projectId ?? null }) : undefined}
                >
                  {list.map((task, index) => (
                    <Card
                      key={task.id}
                      task={task}
                      slot={here === null ? null : here.beforeId === task.id ? 'line' : index >= shiftFrom ? 'shift' : null}
                      projectName={projectId ? null : (projectNames.get(task.projectId) ?? null)}
                      onOpen={() => setQuery(route, { task: task.id })}
                      onPriority={(priority) => void act.run((c) => c.updateTask(task.id, { priority }))}
                    />
                  ))}
                </Column>
              );
            })}
          </div>
          <DragOverlay dropAnimation={dropAnimation}>
            {/* Drawn exactly like the card on the board, so it lands without changing size. */}
            {draggedTask ? <TaskCardFace task={draggedTask} projectName={projectId ? null : (projectNames.get(draggedTask.projectId) ?? null)} overlay /> : null}
          </DragOverlay>
        </DndContext>
      )}
    </div>
  );
}

/** `onAdd` is absent for columns a task cannot be created in (In Review, Done). */
function Column({ status, tasks, slotAtEnd, onAdd, children }: { status: TaskStatus; tasks: Task[]; slotAtEnd: boolean; onAdd: (() => void) | undefined; children: React.ReactNode }) {
  const { setNodeRef } = useDroppable({ id: `col:${status}` });
  return (
    <section className="column" ref={setNodeRef} data-flip={`col:${status}`} data-slot-end={slotAtEnd} aria-label={`${TASK_STATUS_LABEL[status]}, ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`}>
      <div className="column-header">
        {TASK_STATUS_LABEL[status]}
        <span className="count"><Ticker value={tasks.length} /></span>
        {onAdd ? (
          <button type="button" className="column-add" aria-label={`New task in ${TASK_STATUS_LABEL[status]}`} title={`New task in ${TASK_STATUS_LABEL[status]}`} onClick={onAdd}>
            <Plus aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <ul className="column-cards">
        {children}
        {tasks.length === 0 ? <li className="column-empty">{status === 'done' ? 'Only you can move a task here.' : 'Nothing here.'}</li> : null}
        {slotAtEnd ? <li className="drop-line-end" aria-hidden="true" /> : null}
      </ul>
    </section>
  );
}

interface CardProps extends TaskCardProps {
  /** While another card is dragged: `line` marks the gap above this card, `shift` moves it down. */
  slot?: 'line' | 'shift' | null;
}

function Card(props: CardProps) {
  const { task } = props;
  const drag = useDraggable({ id: task.id });
  const drop = useDroppable({ id: `card:${task.id}` });
  const { slot, ...face } = props;
  return (
    <li
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      className="card"
      data-dragging={drag.isDragging}
      data-slot={slot ?? undefined}
      data-flip={`card:${task.id}`}
      {...drag.listeners}
    >
      <TaskCardFace {...face} />
    </li>
  );
}
