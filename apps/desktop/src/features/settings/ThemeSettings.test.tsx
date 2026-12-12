import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_THEMES, readThemes, saveThemes } from '../../app/theme';
import { ThemeSettings } from './ThemeSettings';

const root = document.documentElement;

/** The chosen option in the named switch. */
function chosen(name: string): string | null {
  const group = screen.getByRole('radiogroup', { name });
  return within(group).getAllByRole('radio').find((radio) => radio.getAttribute('aria-checked') === 'true')?.textContent ?? null;
}

function pick(user: ReturnType<typeof userEvent.setup>, group: string, option: string) {
  return user.click(within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name: option }));
}

const link = () => screen.getByRole('button', { name: 'Link the page content and side bar themes' });

describe('ThemeSettings', () => {
  afterEach(() => {
    cleanup();
    // Leave the shared preferences where every test expects to find them.
    saveThemes(DEFAULT_THEMES);
  });

  it('starts linked, with both on System', () => {
    render(<ThemeSettings />);
    expect(chosen('Page content theme')).toBe('System');
    expect(chosen('Side bar theme')).toBe('System');
    expect(link().getAttribute('aria-pressed')).toBe('true');
    expect(root.hasAttribute('data-theme')).toBe(false);
    expect(root.hasAttribute('data-sidebar-theme')).toBe(false);
  });

  it('chooses both while linked, from either switch', async () => {
    const user = userEvent.setup();
    render(<ThemeSettings />);

    await pick(user, 'Page content theme', 'Dark');
    expect(chosen('Side bar theme')).toBe('Dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
    // Linked, the side bar takes the page's colours, so it needs no theme of its own.
    expect(root.hasAttribute('data-sidebar-theme')).toBe(false);

    await pick(user, 'Side bar theme', 'Light');
    expect(chosen('Page content theme')).toBe('Light');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem('prodometer.themeLinked')).toBeNull();
  });

  it('unlinked, chooses each on its own, and keeps that after a reload', async () => {
    const user = userEvent.setup();
    render(<ThemeSettings />);

    await pick(user, 'Page content theme', 'Light');
    await user.click(link());
    expect(link().getAttribute('aria-pressed')).toBe('false');
    expect(root.getAttribute('data-sidebar-theme')).toBe('light');

    await pick(user, 'Side bar theme', 'Dark');
    expect(chosen('Page content theme')).toBe('Light');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(root.getAttribute('data-sidebar-theme')).toBe('dark');

    await pick(user, 'Side bar theme', 'System');
    expect(root.getAttribute('data-sidebar-theme')).toBe('system');
    await pick(user, 'Side bar theme', 'Dark');
    expect(readThemes()).toEqual({ page: 'light', sidebar: 'dark', linked: false });
  });

  it('linking again gives the side bar the page content’s theme', async () => {
    const user = userEvent.setup();
    render(<ThemeSettings />);

    await user.click(link());
    await pick(user, 'Page content theme', 'Light');
    await pick(user, 'Side bar theme', 'Dark');
    await user.click(link());

    expect(link().getAttribute('aria-pressed')).toBe('true');
    expect(chosen('Side bar theme')).toBe('Light');
    expect(root.hasAttribute('data-sidebar-theme')).toBe(false);
    expect(window.localStorage.getItem('prodometer.sidebarTheme')).toBeNull();
    expect(readThemes()).toEqual({ page: 'light', sidebar: 'light', linked: true });
  });

  it('is reachable from the keyboard: the link is a button after the two switches', async () => {
    const user = userEvent.setup();
    render(<ThemeSettings />);
    await user.tab();
    expect(document.activeElement?.closest('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Page content theme');
    await user.tab();
    expect(document.activeElement?.closest('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Side bar theme');
    await user.tab();
    expect(document.activeElement).toBe(link());
    await user.keyboard('{Enter}');
    expect(link().getAttribute('aria-pressed')).toBe('false');
  });
});
