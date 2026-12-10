import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Field } from './components';
import { DatePicker } from './DatePicker';

function Harness({ initial = '2026-12-01', min, max, onChange }: { initial?: string; min?: string; max?: string; onChange?: (iso: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <Field label="Due date">
      <DatePicker
        value={value}
        min={min}
        max={max}
        onChange={(iso) => {
          setValue(iso);
          onChange?.(iso);
        }}
      />
    </Field>
  );
}

afterEach(cleanup);

describe('DatePicker', () => {
  it('shows the date in words, named by its field', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Due date' }).textContent).toBe('December 1, 2026');
  });

  it('shows a placeholder when empty', () => {
    render(<Harness initial="" />);
    expect(screen.getByRole('button', { name: 'Due date' }).textContent).toBe('Choose a date');
  });

  it('opens on the chosen month and picks a day with the pointer', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    expect(screen.getByRole('grid', { name: 'December 2026' })).toBeTruthy();
    expect(screen.getByRole('gridcell', { name: 'December 1, 2026' }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('gridcell', { name: 'December 15, 2026' }));
    expect(onChange).toHaveBeenCalledWith('2026-12-15');
    expect(screen.queryByRole('grid')).toBeNull();
    expect(screen.getByRole('button', { name: 'Due date' }).textContent).toBe('December 15, 2026');
  });

  it('opens a year list from the title and keeps the month and day', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(screen.getByRole('button', { name: 'December 2026, choose a year' }));
    expect(screen.queryByRole('grid')).toBeNull();
    await user.click(screen.getByRole('option', { name: '2025' }));
    expect(screen.getByRole('grid', { name: 'December 2025' })).toBeTruthy();
    await user.click(screen.getByRole('gridcell', { name: 'December 5, 2025' }));
    expect(onChange).toHaveBeenCalledWith('2025-12-05');
  });

  it('moves by day, week and month from the keyboard', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.keyboard('{ArrowRight}{ArrowDown}{PageDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('2027-01-09');
  });

  it('turns the month with the steps', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('grid', { name: 'January 2027' })).toBeTruthy();
  });

  it('does not pick a day outside the allowed range', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness min="2026-12-10" initial="" onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(screen.getByRole('gridcell', { name: 'December 5, 2026' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('clears the date', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenCalledWith('');
    expect(screen.getByRole('button', { name: 'Due date' }).textContent).toBe('Choose a date');
  });

  it('closes on Escape without a change', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.keyboard('{ArrowRight}{Escape}');
    expect(screen.queryByRole('grid')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
