import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './components';

function Host() {
  const [open, setOpen] = useState(true);
  return open ? (
    <Dialog title="Edit" onClose={() => setOpen(false)}>
      <textarea aria-label="Notes" defaultValue="" />
    </Dialog>
  ) : null;
}

const leaving = () => document.body.querySelectorAll('dialog.leaving');

describe('Dialog exit', () => {
  beforeEach(() => {
    // jsdom has no modal dialogs; stand in for the one thing the exit needs.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.body.innerHTML = '';
    // @ts-expect-error restoring jsdom's lack of the method
    delete HTMLDialogElement.prototype.showModal;
  });

  it('leaves a copy that plays the entrance backwards once the dialog is removed, then clears it', () => {
    vi.useFakeTimers();
    render(<Host />);
    const notes = screen.getByLabelText('Notes') as HTMLTextAreaElement;
    notes.value = 'half-typed';
    expect(leaving()).toHaveLength(0);

    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(screen.queryByRole('dialog', { hidden: true, name: 'Edit' })).toBeNull();
    const ghosts = leaving();
    expect(ghosts).toHaveLength(1);
    expect((ghosts[0]!.querySelector('textarea') as HTMLTextAreaElement).value).toBe('half-typed');
    expect((ghosts[0] as HTMLDialogElement).inert).toBe(true);

    act(() => void ghosts[0]!.dispatchEvent(new Event('animationend')));
    expect(leaving()).toHaveLength(0);
  });

  it('clears the copy on time when no animation ends', () => {
    vi.useFakeTimers();
    render(<Host />);
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(leaving()).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(700));
    expect(leaving()).toHaveLength(0);
  });

  it('shows no exit under reduced motion', () => {
    window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    render(<Host />);
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(leaving()).toHaveLength(0);
  });

  it('does not play an exit for the rehearsal unmount of StrictMode', () => {
    render(
      <StrictMode>
        <Host />
      </StrictMode>,
    );
    expect(leaving()).toHaveLength(0);
  });
});
