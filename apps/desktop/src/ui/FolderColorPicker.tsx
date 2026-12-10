// A project's folder icon that is also a button: clicking it opens a small card of folders,
// one per colour in PROJECT_COLORS, and picking one recolours the project's folder.
//
// It follows the dropdown field (ui/Select.tsx): focus stays on the button, the highlighted
// colour is announced through aria-activedescendant, and the card is a listbox.
// Keyboard: Enter, Space or an arrow opens; arrows, Home and End move; Enter or Space picks;
// Esc and Tab close. Styles: app.css, "Folder colour picker".

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { PROJECT_COLORS, type ProjectColor } from '../domain/types';
import { FolderIcon } from './FolderIcon';

export const PROJECT_COLOR_LABEL: Record<ProjectColor, string> = {
  blue: 'Blue',
  teal: 'Teal',
  green: 'Green',
  yellow: 'Yellow',
  orange: 'Orange',
  red: 'Red',
  pink: 'Pink',
  purple: 'Purple',
  grey: 'Grey',
};

/** The token a colour is drawn with, for FolderIcon's `color` prop. */
export const projectColorVar = (color: ProjectColor) => `var(--project-color-${color})`;

const GAP = 6; // between the folder and the card
const MARGIN = 8; // between the card and the window's edge

export function FolderColorPicker({ value, onChange, projectName, className, iconClassName, disabled }: {
  value: ProjectColor;
  onChange: (color: ProjectColor) => void;
  /** Read out with the button, so each folder on a page has its own name. */
  projectName: string;
  /** On the button. */
  className?: string;
  /** On the folder icon inside the button, which sets its size. */
  iconClassName?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [active, setActive] = useState(0);
  const [host, setHost] = useState<Element | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const showing = open && !leaving;
  const chosenIndex = Math.max(PROJECT_COLORS.indexOf(value), 0);
  const last = PROJECT_COLORS.length - 1;

  function show(at = chosenIndex) {
    if (disabled) return;
    // Inside a modal <dialog> the card must live in the dialog, or it would sit under it.
    setHost(triggerRef.current?.closest('dialog') ?? document.body);
    setLeaving(false);
    setOpen(true);
    setActive(at);
  }

  // Leave with motion where the platform animates; close at once where it cannot.
  const close = useCallback(() => {
    const menu = menuRef.current;
    if (menu && typeof menu.getAnimations === 'function') setLeaving(true);
    else {
      setOpen(false);
      setLeaving(false);
    }
  }, []);

  const finish = useCallback(() => {
    setOpen(false);
    setLeaving(false);
  }, []);

  function pick(index: number) {
    const color = PROJECT_COLORS[index];
    if (!color) return;
    close();
    if (color !== value) onChange(color);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const { key } = event;
    const forward = key === 'ArrowRight' || key === 'ArrowDown';
    const back = key === 'ArrowLeft' || key === 'ArrowUp';
    let handled = true;
    if (!showing) {
      if (forward || back || key === 'Enter' || key === ' ') show();
      else if (key === 'Home') show(0);
      else if (key === 'End') show(last);
      else handled = false;
    } else if (forward) setActive(Math.min(active + 1, last));
    else if (back) setActive(Math.max(active - 1, 0));
    else if (key === 'Home') setActive(0);
    else if (key === 'End') setActive(last);
    else if (key === 'Enter' || key === ' ') pick(active);
    else if (key === 'Escape') close();
    else if (key === 'Tab') {
      close();
      handled = false;
    } else handled = false;
    if (handled) {
      // Keep the key from a surrounding dialog (Esc) or card.
      event.preventDefault();
      event.stopPropagation();
    }
  }

  // Place the card under the folder, lined up with its left edge, or above it when there
  // is more room there.
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const r = trigger.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - GAP - MARGIN;
    const above = r.top - GAP - MARGIN;
    const up = menu.offsetHeight > below && above > below;
    menu.classList.toggle('up', up);
    menu.style.top = up ? 'auto' : `${r.bottom + GAP}px`;
    menu.style.bottom = up ? `${window.innerHeight - r.top + GAP}px` : 'auto';
    const width = menu.offsetWidth;
    menu.style.left = `${Math.max(MARGIN, Math.min(r.left, window.innerWidth - width - MARGIN))}px`;
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, host, place]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) close();
    };
    // Capture, so a control that stops its own pointer events still closes this card.
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, close, place]);

  // Under reduced motion no animation runs, so no animationend arrives: close on time.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(finish, 240);
    return () => window.clearTimeout(timer);
  }, [leaving, finish]);

  const optionId = (i: number) => `${listId}-${i}`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={['folder-picker', className].filter(Boolean).join(' ')}
        disabled={disabled}
        title="Folder colour: click to change it"
        role="combobox"
        aria-label={`Folder colour for ${projectName}`}
        aria-haspopup="listbox"
        aria-expanded={showing}
        aria-controls={showing ? listId : undefined}
        aria-activedescendant={showing ? optionId(active) : undefined}
        onClick={(event) => {
          // Not a click on whatever the folder sits in, such as a card that links somewhere.
          event.preventDefault();
          event.stopPropagation();
          if (showing) close();
          else show();
        }}
        onKeyDown={onKeyDown}
        // Space activates a button on key up; the key down already handled it.
        onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <FolderIcon className={iconClassName} color={projectColorVar(value)} aria-hidden="true" />
        <span className="visually-hidden">{PROJECT_COLOR_LABEL[value]}</span>
      </button>
      {open && host
        ? createPortal(
            <div
              ref={menuRef}
              id={listId}
              className={leaving ? 'select-menu folder-picker-menu leaving' : 'select-menu folder-picker-menu'}
              role="listbox"
              aria-label="Folder colour"
              aria-orientation="horizontal"
              style={{ '--swatches': PROJECT_COLORS.length } as CSSProperties}
              // Focus stays on the button; events stay out of the button's surroundings.
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onAnimationEnd={(event) => {
                if (leaving && event.target === event.currentTarget) finish();
              }}
            >
              {PROJECT_COLORS.map((color, i) => (
                <div
                  key={color}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === chosenIndex}
                  aria-label={PROJECT_COLOR_LABEL[color]}
                  title={PROJECT_COLOR_LABEL[color]}
                  className={i === active ? 'folder-picker-option active' : 'folder-picker-option'}
                  onPointerMove={() => setActive(i)}
                  onClick={() => pick(i)}
                >
                  <FolderIcon className="folder-picker-swatch" color={projectColorVar(color)} aria-hidden="true" />
                  {i === chosenIndex ? <Check className="folder-picker-check" aria-hidden="true" /> : null}
                </div>
              ))}
            </div>,
            host,
          )
        : null}
    </>
  );
}
