import { describe, expect, it } from 'vitest';
import type { Task } from '../../domain/types';
import { upNext } from './ProjectUpNext';

const NOW = new Date(2026, 11, 10, 12).getTime();

function task(id: string, over: Partial<Task> = {}): Task {
  return { id, title: id, status: 'todo', dueDate: null, isBlocked: false, ...over } as Task;
}

const ids = (tasks: Task[]) => tasks.map((t) => t.id);

describe('upNext', () => {
  it('puts overdue tasks first, most overdue at the top', () => {
    const result = upNext(
      [task('later', { dueDate: '2026-12-20' }), task('late-1', { dueDate: '2026-12-08' }), task('late-2', { dueDate: '2026-12-01', status: 'in_progress' }), task('soon', { dueDate: '2026-12-11' })],
      NOW,
    );
    expect(ids(result)).toEqual(['late-2', 'late-1', 'soon']);
  });

  it('puts blocked tasks after overdue ones and before tasks due today', () => {
    const result = upNext(
      [task('none'), task('b', { dueDate: '2026-12-15' }), task('blocked', { isBlocked: true, dueDate: '2027-01-30' }), task('today', { dueDate: '2026-12-10' }), task('over', { dueDate: '2026-12-09' })],
      NOW,
    );
    expect(ids(result)).toEqual(['over', 'blocked', 'today']);
    expect(upNext([task('none'), task('b', { dueDate: '2026-12-12' })], NOW)).toEqual([]);
  });

  it('leaves out done tasks and includes backlog tasks that need attention', () => {
    const result = upNext(
      [task('done', { status: 'done', dueDate: '2026-12-01', isBlocked: true }), task('idea', { status: 'backlog', dueDate: '2026-12-20' }), task('old-idea', { status: 'backlog', dueDate: '2026-12-02' }), task('blocked-idea', { status: 'backlog', isBlocked: true }), task('soon-idea', { status: 'backlog', dueDate: '2026-12-11' })],
      NOW,
    );
    expect(ids(result)).toEqual(['old-idea', 'blocked-idea', 'soon-idea']);
  });

  it('shows at most three', () => {
    expect(upNext(['a', 'b', 'c', 'd', 'e'].map((id) => task(id, { isBlocked: true })), NOW)).toHaveLength(3);
  });
});
