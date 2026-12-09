// Theme preference. "system" follows the operating system; the other two force a theme
// by setting data-theme on the root element, which tokens.css responds to.

export type ThemeChoice = 'system' | 'light' | 'dark';

const KEY = 'houston.theme';

export function readTheme(): ThemeChoice {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}

export function saveTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, choice);
  } catch {
    // The preference simply does not persist.
  }
  applyTheme(choice);
}
