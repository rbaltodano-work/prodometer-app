import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Segmented } from './Segmented';

const OPTIONS = [
  { value: 'board', label: 'Board' },
  { value: 'list', label: 'List' },
];

/** jsdom does no layout, so each option is given a place to measure. */
function placeOptions() {
  screen.getAllByRole('radio').forEach((option, i) => {
    Object.defineProperty(option, 'offsetLeft', { configurable: true, value: 2 + i * 70 });
    Object.defineProperty(option, 'offsetTop', { configurable: true, value: 2 });
    Object.defineProperty(option, 'offsetWidth', { configurable: true, value: 60 + i * 10 });
    Object.defineProperty(option, 'offsetHeight', { configurable: true, value: 22 });
  });
}

function Switch({ value }: { value: string }) {
  return <Segmented label="View" value={value} options={OPTIONS} onChange={() => undefined} />;
}

describe('SegmentThumb', () => {
  afterEach(cleanup);

  it('sits behind the chosen option and moves to the next one chosen', () => {
    const { container, rerender } = render(<Switch value="board" />);
    placeOptions();
    rerender(<Switch value="list" />);
    const thumb = container.querySelector<HTMLElement>('.segment-thumb')!;
    expect(thumb.getAttribute('aria-hidden')).toBe('true');
    expect(thumb.style.transform).toBe('translate(72px, 2px)');
    expect(thumb.style.width).toBe('70px');
    expect(thumb.style.height).toBe('22px');

    rerender(<Switch value="board" />);
    expect(thumb.style.transform).toBe('translate(2px, 2px)');
    expect(thumb.style.width).toBe('60px');
  });

  it('is not one of the options', () => {
    render(<Switch value="board" />);
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });
});
