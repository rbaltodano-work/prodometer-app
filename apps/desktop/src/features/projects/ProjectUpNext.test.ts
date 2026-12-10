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

  it('puts blocked tasks after overdue ones, then the rest by due date with undated last', () => {
    const result = upNext(
      [task('none'), task('b', { dueDate: '2026-12-15' }), task('blocked', { isBlocked: true, dueDate: '2027-01-30' }), task('a', { dueDate: '2026-12-12' }), task('over', { dueDate: '2026-12-09' })],
      NOW,
    );
    expect(ids(result)).toEqual(['over', 'blocked', 'a']);
    expect(ids(upNext([task('none'), task('b', { dueDate: '2026-12-15' })], NOW))).toEqual(['b', 'none']);
  });

  it('leaves out done tasks, and backlog tasks unless they are overdue', () => {
    const result = upNext(
      [task('done', { status: 'done', dueDate: '2026-12-01' }), task('idea', { status: 'backlog', dueDate: '2026-12-20' }), task('old-idea', { status: 'backlog', dueDate: '2026-12-02' }), task('x')],
      NOW,
    );
    expect(ids(result)).toEqual(['old-idea', 'x']);
  });

  it('shows at most three', () => {
    expect(upNext(['a', 'b', 'c', 'd', 'e'].map((id) => task(id, {})), NOW)).toHaveLength(3);
  });
});
