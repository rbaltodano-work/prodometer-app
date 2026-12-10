import { describe, expect, it } from 'vitest';
import { SEQUENCE_MILLIS, SHORTCUTS, createShortcutReader, isTyping, type KeyPress } from './shortcuts';

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({ key, ctrlKey: false, metaKey: false, altKey: false, typing: false, dialogOpen: false, ...extra });

function reader() {
  const clock = { now: 0 };
  return { read: createShortcutReader(() => clock.now), clock };
}

describe('shortcut reader', () => {
  it('opens search with Ctrl+K or ⌘K, even from a field, but not over a dialog', () => {
    const { read } = reader();
    expect(read(press('k', { ctrlKey: true }))).toEqual({ kind: 'search' });
    expect(read(press('k', { metaKey: true, typing: true }))).toEqual({ kind: 'search' });
    expect(read(press('K', { ctrlKey: true }))).toEqual({ kind: 'search' });
    expect(read(press('k', { ctrlKey: true, dialogOpen: true }))).toBeNull();
  });

  it('reads single keys', () => {
    const { read } = reader();
    expect(read(press('/'))).toEqual({ kind: 'search' });
    expect(read(press('?'))).toEqual({ kind: 'help' });
    expect(read(press('c'))).toEqual({ kind: 'new', what: 'task' });
    expect(read(press('r'))).toEqual({ kind: 'new', what: 'request' });
    expect(read(press('p'))).toEqual({ kind: 'new', what: 'project' });
  });

  it('reads g then a key as a page, within the time allowed', () => {
    const { read, clock } = reader();
    expect(read(press('g'))).toBeNull();
    expect(read(press('t'))).toEqual({ kind: 'go', path: '/tasks' });
    // The pending g is used up.
    expect(read(press('t'))).toBeNull();

    read(press('g'));
    clock.now += SEQUENCE_MILLIS + 1;
    expect(read(press('i'))).toBeNull();

    read(press('g'));
    expect(read(press('p'))).toEqual({ kind: 'go', path: '/projects' });
  });

  it('ignores keys while typing, in a dialog, with modifiers, or with Shift on a letter', () => {
    const { read } = reader();
    expect(read(press('c', { typing: true }))).toBeNull();
    expect(read(press('/', { dialogOpen: true }))).toBeNull();
    expect(read(press('c', { altKey: true }))).toBeNull();
    expect(read(press('c', { ctrlKey: true }))).toBeNull();
    expect(read(press('C'))).toBeNull();
    // A g typed in a field does not wait for a second key.
    read(press('g', { typing: true }));
    expect(read(press('t'))).toBeNull();
  });

  it('has one action per key sequence', () => {
    const sequences = SHORTCUTS.map((s) => s.keys.join(' '));
    expect(new Set(sequences).size).toBe(sequences.length);
  });
});

describe('isTyping', () => {
  it('is true in fields and menus and false elsewhere', () => {
    document.body.innerHTML = '<input id="a"><textarea id="b"></textarea><div role="listbox"><div id="c" role="option"></div></div><button id="d"></button><div id="e"></div>';
    for (const id of ['a', 'b', 'c']) expect(isTyping(document.getElementById(id))).toBe(true);
    for (const id of ['d', 'e']) expect(isTyping(document.getElementById(id))).toBe(false);
    expect(isTyping(null)).toBe(false);
    document.body.innerHTML = '';
  });
});
