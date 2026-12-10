import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFold } from './useFold';

function Folding() {
  const fold = useFold<HTMLUListElement>();
  return (
    <>
      <button type="button" aria-expanded={fold.open} onClick={fold.toggle}>
        Projects
      </button>
      {fold.shown ? (
        <ul ref={fold.ref} aria-label="Projects" data-motion={fold.motion ?? undefined}>
          <li>Parcel Atlas</li>
        </ul>
      ) : null}
    </>
  );
}

const list = () => screen.queryByRole('list', { name: 'Projects' });

describe('useFold', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('starts open with no motion, and closes at once when there is nothing to play', () => {
    render(<Folding />);
    expect(list()?.hasAttribute('data-motion')).toBe(false);
    act(() => screen.getByRole('button').click());
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false');
    expect(list()).toBeNull();
  });

  it('keeps the list until its closing animations finish, then plays the opening', async () => {
    let finish = () => undefined as void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    // jsdom has no Web Animations; stand in one animation that ends when told to.
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', { configurable: true, value: () => [{ finished }] });
    try {
      render(<Folding />);
      act(() => screen.getByRole('button').click());
      expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false');
      expect(list()?.getAttribute('data-motion')).toBe('closing');

      await act(async () => finish());
      expect(list()).toBeNull();

      act(() => screen.getByRole('button').click());
      expect(list()?.getAttribute('data-motion')).toBe('opening');
    } finally {
      delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations;
    }
  });
});
