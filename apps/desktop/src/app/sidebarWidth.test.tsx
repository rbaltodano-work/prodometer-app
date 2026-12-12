import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SIDEBAR, FOLDED, MAX, MIN, dragStep, keyStep, normalizeSidebar, readSidebar, restoreSidebar, saveSidebar, useSidebarWidth } from './sidebarWidth';

const KEY = 'prodometer.sidebar-width.v1';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.style.removeProperty('--sidebar-width');
});

describe('keys on the sidebar edge', () => {
  const at = (width: number, folded = false) => ({ width, folded });

  it('resizes by 16px with the arrows, within the limits', () => {
    expect(keyStep(at(232), 'ArrowRight')).toEqual(at(248));
    expect(keyStep(at(232), 'ArrowLeft')).toEqual(at(216));
    expect(keyStep(at(MAX - 4), 'ArrowRight')).toEqual(at(MAX));
    expect(keyStep(at(MIN + 4), 'ArrowLeft')).toEqual(at(MIN));
  });

  it('folds with ← at the narrowest, and unfolds with → to the width it had', () => {
    expect(keyStep(at(MIN), 'ArrowLeft')).toEqual(at(MIN, true));
    expect(keyStep(at(280, true), 'ArrowRight')).toEqual(at(280));
    expect(keyStep(at(280, true), 'ArrowLeft')).toEqual(at(280, true));
  });

  it('folds or unfolds with Enter and Space; Home folds and End goes to the widest', () => {
    expect(keyStep(at(280), 'Enter')).toEqual(at(280, true));
    expect(keyStep(at(280, true), ' ')).toEqual(at(280));
    expect(keyStep(at(280), 'Home')).toEqual(at(280, true));
    expect(keyStep(at(280, true), 'End')).toEqual(at(MAX));
  });

  it('leaves other keys alone', () => {
    expect(keyStep(at(280), 'Tab')).toBeNull();
    expect(keyStep(at(280), 'ArrowUp')).toBeNull();
  });
});

describe('dragging the sidebar edge', () => {
  it('follows the pointer within the limits', () => {
    expect(dragStep(300.4, 232)).toEqual({ width: 300, folded: false });
    expect(dragStep(150, 232)).toEqual({ width: MIN, folded: false });
    expect(dragStep(900, 232)).toEqual({ width: MAX, folded: false });
  });

  it('folds past 132px, keeping the width from before the drag', () => {
    expect(dragStep(131, 280)).toEqual({ width: 280, folded: true });
    expect(dragStep(132, 280)).toEqual({ width: MIN, folded: false });
  });
});

describe('the stored width', () => {
  it('keeps a usable width and a fold, and nothing else', () => {
    expect(normalizeSidebar({ width: 300, folded: true, extra: 1 })).toEqual({ width: 300, folded: true });
    expect(normalizeSidebar({ width: 9999, folded: 'yes' })).toEqual({ width: MAX, folded: false });
    expect(normalizeSidebar({ width: 'wide' })).toEqual(DEFAULT_SIDEBAR);
    expect(normalizeSidebar(null)).toEqual(DEFAULT_SIDEBAR);
  });

  it('reads back what was saved, and the usual width when nothing or something unreadable is stored', () => {
    expect(readSidebar()).toEqual(DEFAULT_SIDEBAR);
    saveSidebar({ width: 296, folded: true });
    expect(readSidebar()).toEqual({ width: 296, folded: true });
    window.localStorage.setItem(KEY, '{not json');
    expect(readSidebar()).toEqual(DEFAULT_SIDEBAR);
  });

  it('stores nothing for the usual width', () => {
    saveSidebar({ width: 296, folded: false });
    saveSidebar(DEFAULT_SIDEBAR);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('is put in place on load, before anything is drawn', () => {
    saveSidebar({ width: 296, folded: false });
    restoreSidebar();
    expect(document.documentElement.style.getPropertyValue('--sidebar-width')).toBe('296px');
    saveSidebar({ width: 296, folded: true });
    restoreSidebar();
    expect(document.documentElement.style.getPropertyValue('--sidebar-width')).toBe(`${FOLDED}px`);
    expect(document.documentElement.classList.contains('sidebar-resizing')).toBe(false);
  });
});

function Handle() {
  const { folded, handleProps } = useSidebarWidth();
  return (
    <>
      <div {...handleProps} />
      <p>{folded ? 'folded' : 'open'}</p>
    </>
  );
}

describe('the sidebar edge', () => {
  it('is a focusable separator that says its width', () => {
    render(<Handle />);
    const handle = screen.getByRole('separator', { name: 'Sidebar width' });
    expect(handle.tabIndex).toBe(0);
    expect(handle.getAttribute('aria-valuenow')).toBe('232');
    expect(handle.getAttribute('aria-valuemin')).toBe(String(FOLDED));
    expect(handle.getAttribute('aria-valuemax')).toBe(String(MAX));
    expect(handle.getAttribute('aria-valuetext')).toBe('232 pixels');
  });

  it('resizes, folds and unfolds from the keyboard, and remembers it', () => {
    render(<Handle />);
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle.getAttribute('aria-valuenow')).toBe('248');
    expect(document.documentElement.style.getPropertyValue('--sidebar-width')).toBe('248px');
    expect(readSidebar()).toEqual({ width: 248, folded: false });

    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(handle.getAttribute('aria-valuetext')).toBe('Folded to icons');
    expect(handle.getAttribute('aria-valuenow')).toBe(String(FOLDED));
    expect(screen.getByText('folded')).toBeTruthy();
    expect(readSidebar()).toEqual({ width: 248, folded: true });

    fireEvent.keyDown(handle, { key: ' ' });
    expect(handle.getAttribute('aria-valuenow')).toBe('248');
    fireEvent.keyDown(handle, { key: 'End' });
    expect(readSidebar()).toEqual({ width: MAX, folded: false });
  });

  it('starts from what was remembered', () => {
    saveSidebar({ width: 280, folded: true });
    render(<Handle />);
    expect(screen.getByRole('separator').getAttribute('aria-valuetext')).toBe('Folded to icons');
    fireEvent.doubleClick(screen.getByRole('separator'));
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('280');
  });

  it('leaves keys with a modifier to the window', () => {
    render(<Handle />);
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowRight', ctrlKey: true });
    expect(handle.getAttribute('aria-valuenow')).toBe('232');
  });
});
