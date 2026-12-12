import { useState } from 'react';
import { WORKSPACE_BOARD, useBoardBackground, useCustomColors } from '../../app/boardBackground';
import { href } from '../../app/router';
import { AmbientArea } from '../../ui/AmbientField';
import { Board } from './Board';

export function TasksPage() {
  const [background] = useBoardBackground(WORKSPACE_BOARD);
  const [customColors] = useCustomColors(WORKSPACE_BOARD);
  const [carrying, setCarrying] = useState(false);

  return (
    <AmbientArea pattern={background} paused={carrying} customColors={customColors}>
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
        <Board onCarrying={setCarrying} />
      </div>
    </AmbientArea>
  );
}
