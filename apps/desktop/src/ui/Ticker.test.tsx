// The rolling number: it must never change what the page says, only how a change looks.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Ticker } from './Ticker';

afterEach(cleanup);

function chars(container: HTMLElement, selector: string): string[] {
  return Array.from(container.querySelectorAll(selector)).map((el) => el.getAttribute('data-char') ?? '');
}

describe('Ticker', () => {
  it('shows the value as plain text and does not roll on first render', () => {
    const { container } = render(<Ticker value={12} />);
    expect(container.textContent).toBe('12');
    expect(container.querySelector('.ticker-layer')).toBeNull();
  });

  it('rolls only the changed characters, upward when the value rises', () => {
    const { container, rerender } = render(<Ticker value={129} />);
    rerender(<Ticker value={131} />);
    const layer = container.querySelector('.ticker-layer');
    expect(layer?.classList.contains('ticker-up')).toBe(true);
    expect(chars(container, '.ticker-out')).toEqual(['2', '9']);
    expect(chars(container, '.ticker-in')).toEqual(['3', '1']);
    // The rolling layer adds no text: the page still reads the new value once.
    expect(container.textContent).toBe('131');
  });

  it('rolls downward when the value falls, matching places from the right', () => {
    const { container, rerender } = render(<Ticker value={10} />);
    rerender(<Ticker value={9} />);
    expect(container.querySelector('.ticker-layer')?.classList.contains('ticker-down')).toBe(true);
    expect(chars(container, '.ticker-out')).toEqual(['1', '0']);
    expect(chars(container, '.ticker-in')).toEqual(['', '9']);
    expect(container.querySelector('.ticker-cell-gone')).not.toBeNull();
  });

  it('formats the value and removes the layer once every character has landed', () => {
    const { container, rerender } = render(<Ticker value={50} format={(n) => `${n}%`} />);
    rerender(<Ticker value={75} format={(n) => `${n}%`} />);
    expect(container.textContent).toBe('75%');
    const arriving = container.querySelectorAll('.ticker-in');
    expect(arriving).toHaveLength(2);
    // jsdom has no AnimationEvent, so React listens for the prefixed name there.
    act(() => arriving.forEach((el) => fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true }))));
    expect(container.querySelector('.ticker-layer')).toBeNull();
    expect(container.querySelector('.ticker-rolling')).toBeNull();
  });
});
