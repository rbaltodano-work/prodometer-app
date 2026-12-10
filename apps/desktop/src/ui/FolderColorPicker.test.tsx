import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectColor } from '../domain/types';
import { FolderColorPicker } from './FolderColorPicker';

function Harness({ onChange, onOuterClick }: { onChange?: (color: ProjectColor) => void; onOuterClick?: () => void }) {
  const [color, setColor] = useState<ProjectColor>('blue');
  return (
    // Stands for a card that reacts to clicks; the folder's own clicks must not reach it.
    <div onClick={onOuterClick}>
      <FolderColorPicker
        value={color}
        projectName="Parcel Atlas"
        onChange={(c) => {
          setColor(c);
          onChange?.(c);
        }}
      />
    </div>
  );
}

const folder = () => screen.getByRole('combobox', { name: 'Folder colour for Parcel Atlas' });

afterEach(cleanup);

describe('FolderColorPicker', () => {
  it('draws the folder in its colour token and says which colour it is', () => {
    render(<Harness />);
    expect(folder().getAttribute('aria-expanded')).toBe('false');
    expect(folder().textContent).toBe('Blue');
    expect(folder().querySelector('svg')?.style.getPropertyValue('--folder-color')).toBe('var(--project-color-blue)');
  });

  it('opens on a click with every colour, the chosen one marked, and picks another', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onOuterClick = vi.fn();
    render(<Harness onChange={onChange} onOuterClick={onOuterClick} />);

    await user.click(folder());
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.getAttribute('aria-label'))).toEqual(['Blue', 'Teal', 'Green', 'Yellow', 'Orange', 'Red', 'Pink', 'Purple', 'Grey']);
    expect(screen.getByRole('option', { name: 'Blue' }).getAttribute('aria-selected')).toBe('true');

    await user.click(screen.getByRole('option', { name: 'Pink' }));
    expect(onChange).toHaveBeenCalledWith('pink');
    expect(onOuterClick).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(folder().textContent).toBe('Pink');
  });

  it('does not call onChange when the chosen colour is picked again', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(folder());
    await user.click(screen.getByRole('option', { name: 'Blue' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('works from the keyboard: arrows move, Home and End jump, Enter picks, Escape closes', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    folder().focus();

    await user.keyboard('{ArrowDown}');
    const active = () => document.getElementById(folder().getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-label');
    expect(active()).toBe('Blue');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(active()).toBe('Green');
    await user.keyboard('{ArrowLeft}');
    expect(active()).toBe('Teal');
    await user.keyboard('{End}');
    expect(active()).toBe('Grey');
    await user.keyboard('{Home}');
    expect(active()).toBe('Blue');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    await user.keyboard('{Enter}{ArrowRight}{ArrowRight}{ArrowRight}{Enter}');
    expect(onChange).toHaveBeenCalledWith('yellow');
    expect(document.activeElement).toBe(folder());
  });

  it('closes on a press outside', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Harness />
        <button type="button">Elsewhere</button>
      </>,
    );
    await user.click(folder());
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
