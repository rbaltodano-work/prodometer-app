import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Flag } from 'lucide-react';
import { Field } from './components';
import { Select } from './Select';

const OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High', disabled: true },
  { value: 'urgent', label: 'Urgent', icon: Flag },
];

function Harness({ onChange }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('medium');
  return (
    <Field label="Priority">
      <Select
        value={value}
        options={OPTIONS}
        onChange={(v) => {
          setValue(v);
          onChange?.(v);
        }}
      />
    </Field>
  );
}

afterEach(cleanup);

describe('Select', () => {
  it('shows the chosen option and takes its name from the field label', () => {
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: 'Priority' });
    expect(trigger.textContent).toBe('Medium');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens on a click, marks the chosen option and picks another', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('combobox'));
    expect(screen.getByRole('option', { name: 'Medium' }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('option', { name: 'Urgent' }));
    expect(onChange).toHaveBeenCalledWith('urgent');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('combobox').textContent).toBe('Urgent');
    expect(screen.getByRole('combobox').querySelector('.select-icon')).toBeTruthy();
  });

  it('works from the keyboard and skips disabled options', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    screen.getByRole('combobox').focus();
    await user.keyboard('{ArrowDown}');
    const trigger = screen.getByRole('combobox');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('urgent');
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on Escape without changing the value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    screen.getByRole('combobox').focus();
    await user.keyboard('{Enter}{ArrowUp}{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('jumps to an option by typing its first letter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    screen.getByRole('combobox').focus();
    await user.keyboard('u{Enter}');
    expect(onChange).toHaveBeenCalledWith('urgent');
  });

  it('closes on a press outside', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Harness />
        <button type="button">Elsewhere</button>
      </>,
    );
    await user.click(screen.getByRole('combobox'));
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('shows a placeholder when no option has the value', () => {
    render(<Select aria-label="Move" value="" placeholder="Move" options={[{ value: 'up', label: 'Up one' }]} onChange={() => {}} />);
    expect(screen.getByRole('combobox', { name: 'Move' }).textContent).toBe('Move');
  });
});
