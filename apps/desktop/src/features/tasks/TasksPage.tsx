import { href } from '../../app/router';
import { Board } from './Board';

export function TasksPage() {
  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Tasks</h1>
        <span className="page-summary">Every task in this workspace. Drag a card, or open it to move it.</span>
        <div className="actions">
          <a className="button button-primary" href={href('/tasks', { new: 'task' })}>
            New task
          </a>
        </div>
      </header>
      <div className="page-body">
        <Board />
      </div>
    </>
  );
}
