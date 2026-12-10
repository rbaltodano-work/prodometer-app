import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../domain/types';
import { TaskCardFace } from './TaskCard';

const TASK = {
  id: 't1',
  displayId: 'ATLAS-7',
  title: 'Export selected parcels to CSV',
  status: 'todo',
  priority: 'urgent',
  dueDate: null,
  isBlocked: false,
  reviewState: null,
  assignee: null,
} as unknown as Task;

afterEach(cleanup);

describe('TaskCardFace priority', () => {
  it('shows the priority as an icon at the top, not as a badge', () => {
    const { container } = render(<TaskCardFace task={TASK} projectName={null} onPriority={() => {}} />);
    const trigger = screen.getByRole('combobox', { name: 'Priority of ATLAS-7' });
    expect(container.querySelector('.card-top')?.contains(trigger)).toBe(true);
    expect(trigger.querySelector('.select-icon')).toBeTruthy();
    expect(trigger.querySelector('.select-chevron')).toBeNull();
    expect(container.querySelector('.card-badges')?.textContent).toBe('');
  });

  it('changes the priority from the menu the icon opens', async () => {
    const user = userEvent.setup();
    const onPriority = vi.fn();
    render(<TaskCardFace task={TASK} projectName={null} onPriority={onPriority} />);
    await user.click(screen.getByRole('combobox', { name: 'Priority of ATLAS-7' }));
    expect(screen.getByRole('option', { name: 'Urgent' }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('option', { name: 'Low' }));
    expect(onPriority).toHaveBeenCalledWith('low');
  });

  it('works from the keyboard', async () => {
    const user = userEvent.setup();
    const onPriority = vi.fn();
    render(<TaskCardFace task={TASK} projectName={null} onPriority={onPriority} />);
    screen.getByRole('combobox', { name: 'Priority of ATLAS-7' }).focus();
    await user.keyboard('{Enter}{Home}{Enter}');
    expect(onPriority).toHaveBeenCalledWith('low');
  });

  it('only shows the priority where it cannot be changed', () => {
    render(<TaskCardFace task={TASK} projectName={null} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('img', { name: 'Urgent priority' })).toBeTruthy();
  });
});
