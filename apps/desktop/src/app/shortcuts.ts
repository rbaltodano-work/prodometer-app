// Keyboard shortcuts for the whole window.
//
// One table (SHORTCUTS) is both what the keys do and what the help lists, so the two
// cannot disagree. Shortcuts are single keys or "g" followed by a key, and they are
// ignored while the person is typing in a field, using a menu, or has a dialog open; the
// one exception is Ctrl+K (⌘K on a Mac), which opens search from a field too.

export type ShortcutAction =
  | { kind: 'search' }
  | { kind: 'help' }
  | { kind: 'go'; path: string }
  | { kind: 'new'; what: 'task' | 'request' | 'project' };

export interface Shortcut {
  /** Keys pressed one after another; "Mod" is Ctrl, or ⌘ on a Mac. */
  keys: string[];
  label: string;
  action: ShortcutAction;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { keys: ['Mod', 'K'], label: 'Search', action: { kind: 'search' } },
  { keys: ['/'], label: 'Search', action: { kind: 'search' } },
  { keys: ['C'], label: 'New task', action: { kind: 'new', what: 'task' } },
  { keys: ['R'], label: 'Capture a request', action: { kind: 'new', what: 'request' } },
  { keys: ['P'], label: 'New project', action: { kind: 'new', what: 'project' } },
  { keys: ['G', 'O'], label: 'Go to Overview', action: { kind: 'go', path: '/' } },
  { keys: ['G', 'P'], label: 'Go to Projects', action: { kind: 'go', path: '/projects' } },
  { keys: ['G', 'T'], label: 'Go to Tasks', action: { kind: 'go', path: '/tasks' } },
  { keys: ['G', 'A'], label: 'Go to Activity', action: { kind: 'go', path: '/activity' } },
  { keys: ['G', 'I'], label: 'Go to Inbox', action: { kind: 'go', path: '/inbox' } },
  { keys: ['G', 'S'], label: 'Go to Settings', action: { kind: 'go', path: '/settings' } },
  { keys: ['?'], label: 'Show these shortcuts', action: { kind: 'help' } },
];

/** How long after "g" the second key still counts. */
export const SEQUENCE_MILLIS = 1500;

/** What the reader needs to know about a key press. */
export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** Focus is in a field, a menu or anything else that takes typed keys. */
  typing: boolean;
  /** A dialog is open. */
  dialogOpen: boolean;
}

/**
 * Returns a function that reads key presses one at a time and says which shortcut, if
 * any, a press completes. It remembers a pending "g" between presses.
 */
export function createShortcutReader(now: () => number = () => Date.now()) {
  let pendingSince: number | null = null;

  return (press: KeyPress): ShortcutAction | null => {
    const key = press.key.length === 1 ? press.key.toLowerCase() : press.key;
    const pending = pendingSince !== null && now() - pendingSince <= SEQUENCE_MILLIS;
    pendingSince = null;

    if ((press.ctrlKey || press.metaKey) && !press.altKey && key === 'k') return press.dialogOpen ? null : { kind: 'search' };
    if (press.ctrlKey || press.metaKey || press.altKey || press.typing || press.dialogOpen) return null;

    const typed = press.key.length === 1 ? press.key.toUpperCase() : press.key;
    if (pending) {
      const match = SHORTCUTS.find((s) => s.keys.length === 2 && s.keys[0] === 'G' && s.keys[1] === typed);
      return match ? match.action : null;
    }
    if (key === 'g') {
      pendingSince = now();
      return null;
    }
    // Lower-case letters only: Shift+C is not C. "?" and "/" are what they are.
    if (press.key.length === 1 && /[A-Z]/.test(press.key)) return null;
    const match = SHORTCUTS.find((s) => s.keys.length === 1 && s.keys[0] === typed);
    return match ? match.action : null;
  };
}

/** Whether focus is somewhere that takes typed keys, so single-key shortcuts must not fire. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="listbox"], [role="menu"], [role="grid"]') !== null;
}

export function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

/** A key as it is printed on the keyboard here. */
export function keyLabel(key: string): string {
  if (key === 'Mod') return isMac() ? '⌘' : 'Ctrl';
  if (key === 'Alt') return isMac() ? '⌥' : 'Alt';
  return key;
}
