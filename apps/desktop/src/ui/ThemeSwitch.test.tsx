import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_THEMES, saveThemes, useThemes } from '../app/theme';
import { ThemeSwitch } from './ThemeSwitch';

function Harness() {
  const [themes, { setPage }] = useThemes();
  return <ThemeSwitch value={themes.page} onChange={setPage} />;
}

/** The name of the chosen segment. */
function checked(): string | null {
  return screen.getAllByRole('radio').find((radio) => radio.getAttribute('aria-checked') === 'true')?.textContent ?? null;
}

describe('ThemeSwitch', () => {
  afterEach(() => {
    cleanup();
    // Leave the shared preference where every test expects to find it.
    saveThemes(DEFAULT_THEMES);
  });

  it('applies and saves the choice', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(checked()).toBe('System');

    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('prodometer.theme')).toBe('dark');
    expect(checked()).toBe('Dark');

    await user.click(screen.getByRole('radio', { name: 'System' }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(window.localStorage.getItem('prodometer.theme')).toBeNull();
  });

  it('is one tab stop, and the arrow keys move the choice', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getAllByRole('radio').map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);

    screen.getByRole('radio', { name: 'System' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(checked()).toBe('Light');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Light' }));

    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    await user.keyboard('{Home}');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});
