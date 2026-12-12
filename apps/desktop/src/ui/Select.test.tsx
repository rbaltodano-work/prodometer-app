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
  describe('with a submenu', () => {
    const NESTED = [
      { value: 'off', label: 'Off' },
      {
        value: 'garden:golden',
        label: 'Garden',
        submenu: [
          { value: 'garden:clear', label: 'Clear' },
          { value: 'garden:golden', label: 'Golden' },
          { value: 'garden:rainy', label: 'Rain' },
        ],
      },
    ];

    function Nested({ onChange, start = 'off' }: { onChange?: (value: string) => void; start?: string }) {
      const [value, setValue] = useState(start);
      return (
        <Select
          aria-label="Background"
          value={value}
          options={NESTED}
          onChange={(v) => {
            setValue(v);
            onChange?.(v);
          }}
        />
      );
    }

    it('opens the submenu instead of choosing its option, and chooses from it', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Nested onChange={onChange} />);
      await user.click(screen.getByRole('combobox'));
      await user.click(screen.getByRole('option', { name: 'Garden' }));
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('listbox', { name: 'Garden' })).toBeTruthy();
      await user.click(screen.getByRole('option', { name: 'Rain' }));
      expect(onChange).toHaveBeenCalledWith('garden:rainy');
      expect(screen.getByRole('combobox').textContent).toBe('Garden: Rain');
    });

    it('marks the option that holds the choice, and the choice in its submenu', async () => {
      const user = userEvent.setup();
      render(<Nested start="garden:clear" />);
      await user.click(screen.getByRole('combobox'));
      expect(screen.getByRole('option', { name: 'Garden' }).getAttribute('aria-selected')).toBe('true');
      await user.keyboard('{ArrowRight}');
      expect(screen.getByRole('option', { name: 'Clear' }).getAttribute('aria-selected')).toBe('true');
    });

    it('works from the keyboard: Right goes in, Left comes back, Enter chooses', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Nested onChange={onChange} />);
      const trigger = screen.getByRole('combobox');
      trigger.focus();
      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}');
      expect(screen.getByRole('listbox', { name: 'Garden' })).toBeTruthy();
      expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Clear' }).id);
      await user.keyboard('{ArrowLeft}');
      expect(screen.queryByRole('listbox', { name: 'Garden' })).toBeNull();
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      await user.keyboard('{Enter}{ArrowDown}{ArrowDown}{Enter}');
      expect(onChange).toHaveBeenCalledWith('garden:rainy');
      expect(document.activeElement).toBe(trigger);
    });

    it('Escape in the submenu goes back to the menu; a second Escape closes it', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Nested onChange={onChange} />);
      screen.getByRole('combobox').focus();
      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}{Escape}');
      expect(screen.queryByRole('listbox', { name: 'Garden' })).toBeNull();
      expect(screen.getByRole('combobox').getAttribute('aria-expanded')).toBe('true');
      await user.keyboard('{Escape}');
      expect(screen.getByRole('combobox').getAttribute('aria-expanded')).toBe('false');
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe('with a panel', () => {
    function PanelHarness() {
      const [value, setValue] = useState('plain');
      return (
        <Select
          aria-label="Look"
          value={value}
          options={[
            { value: 'plain', label: 'Plain' },
            { value: 'custom', label: 'Custom', swatch: 'red', panel: <button type="button">Edit colors</button>, panelLabel: 'Custom colors' },
          ]}
          onChange={setValue}
        />
      );
    }

    it('keeps the menu open when its option is picked, shows the panel and widens the swatch', async () => {
      const user = userEvent.setup();
      render(<PanelHarness />);
      await user.click(screen.getByRole('combobox', { name: 'Look' }));
      expect(screen.queryByRole('group', { name: 'Custom colors' })).toBeNull();
      await user.click(screen.getByRole('option', { name: 'Custom' }));
      expect(screen.getByRole('combobox').getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('group', { name: 'Custom colors' })).toBeTruthy();
      expect(document.querySelector('.select-option-swatch.wide')).toBeTruthy();
    });

    it('Tab moves into the panel and Escape there goes back to the trigger', async () => {
      const user = userEvent.setup();
      render(<PanelHarness />);
      const trigger = screen.getByRole('combobox', { name: 'Look' });
      trigger.focus();
      await user.keyboard('{ArrowDown}{End}{Enter}');
      await user.keyboard('{Tab}');
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit colors' }));
      await user.keyboard('{Escape}');
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
    });
  });
});
