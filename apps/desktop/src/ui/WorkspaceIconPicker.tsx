// A workspace's icon that is also a button: clicking it opens a small card with a grid of
// icons (one per name in WORKSPACE_ICON_NAMES) and, under it, a row of dots, one per project
// folder colour. Picking an icon or a dot changes the workspace; the card stays open so both
// can be set, and closes on Esc, Tab or a click outside it. The icon is drawn in the chosen
// colour, here and in the grid.
//
// It follows the dropdown field (ui/Select.tsx) and the folder colour picker: focus stays on
// the button, the highlighted icon or dot is announced through aria-activedescendant, and the
// card is one listbox of two groups. Keyboard: Enter, Space or an arrow opens; arrows move
// (up and down by a row, and between the grid and the dots), Home and End jump; Enter or
// Space picks. Styles: app.css, "Workspace icon picker".

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { PROJECT_COLORS, WORKSPACE_ICON_NAMES, type ProjectColor, type WorkspaceIconName } from '../domain/types';
import { PROJECT_COLOR_LABEL, projectColorVar } from './FolderColorPicker';
import { WORKSPACE_ICONS } from './icons';

const COLUMNS = 5;
const ICON_COUNT = WORKSPACE_ICON_NAMES.length;
const LAST = ICON_COUNT + PROJECT_COLORS.length - 1;
const GAP = 6; // between the button and the card
const MARGIN = 8; // between the card and the window's edge

/** The CSS colour an icon is drawn in; none leaves it the ordinary text colour. */
export const workspaceIconColor = (color: ProjectColor | null): string | undefined => (color ? projectColorVar(color) : undefined);

/** Where a key moves the highlight to. Icons are positions 0 to 19 and the dots follow, 20 to 28. */
function moveFrom(at: number, key: string): number | null {
  const inDots = at >= ICON_COUNT;
  if (key === 'Home') return 0;
  if (key === 'End') return LAST;
  if (key === 'ArrowRight') return Math.min(at + 1, inDots ? LAST : ICON_COUNT - 1);
  if (key === 'ArrowLeft') return Math.max(at - 1, inDots ? ICON_COUNT : 0);
  if (key === 'ArrowDown') return inDots ? at : at + COLUMNS < ICON_COUNT ? at + COLUMNS : ICON_COUNT;
  if (key === 'ArrowUp') return inDots ? ICON_COUNT - COLUMNS + ((at - ICON_COUNT) % COLUMNS) : Math.max(at - COLUMNS, 0);
  return null;
}

export function WorkspaceIconPicker({ value, color, onChange, onColorChange, workspaceName, disabled }: {
  value: WorkspaceIconName;
  color: ProjectColor | null;
  onChange: (icon: WorkspaceIconName) => void;
  onColorChange: (color: ProjectColor) => void;
  /** Read out with the button, so each workspace in a list has its own. */
  workspaceName: string;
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
  const chosenIndex = Math.max(WORKSPACE_ICON_NAMES.indexOf(value), 0);
  const Chosen = WORKSPACE_ICONS[value].icon;
  const tint = workspaceIconColor(color);

  function show(at = chosenIndex) {
    if (disabled) return;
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

  /** Chooses the icon or dot at a position. The card stays open. */
  function pick(index: number) {
    if (index < ICON_COUNT) {
      const icon = WORKSPACE_ICON_NAMES[index];
      if (icon && icon !== value) onChange(icon);
    } else {
      const dot = PROJECT_COLORS[index - ICON_COUNT];
      if (dot && dot !== color) onColorChange(dot);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const { key } = event;
    const target = moveFrom(showing ? active : chosenIndex, key);
    let handled = true;
    if (!showing) {
      if (target !== null) show(key === 'Home' || key === 'End' ? target : undefined);
      else if (key === 'Enter' || key === ' ') show();
      else handled = false;
    } else if (target !== null) setActive(target);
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

  // Place the card under the button, lined up with its left edge, or above it when there is
  // more room there.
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
        className="workspace-icon-button"
        style={{ color: tint }}
        disabled={disabled}
        title="Icon and color: click to change them"
        role="combobox"
        aria-label={`Icon for ${workspaceName}`}
        aria-haspopup="listbox"
        aria-expanded={showing}
        aria-controls={showing ? listId : undefined}
        aria-activedescendant={showing ? optionId(active) : undefined}
        onClick={() => (showing ? close() : show())}
        onKeyDown={onKeyDown}
        // Space activates a button on key up; the key down already handled it.
        onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Chosen className="workspace-icon" aria-hidden="true" />
        <span className="visually-hidden">
          {WORKSPACE_ICONS[value].label}
          {color ? `, ${PROJECT_COLOR_LABEL[color].toLowerCase()}` : ''}
        </span>
      </button>
      {open && host
        ? createPortal(
            <div
              ref={menuRef}
              id={listId}
              className={leaving ? 'select-menu icon-picker-menu leaving' : 'select-menu icon-picker-menu'}
              role="listbox"
              aria-label="Workspace icon and color"
              // An icon and a colour are each chosen, so two things are selected at once.
              aria-multiselectable="true"
              style={{ '--columns': COLUMNS } as CSSProperties}
              // Focus stays on the button; events stay out of the button's surroundings.
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onAnimationEnd={(event) => {
                if (leaving && event.target === event.currentTarget) finish();
              }}
            >
              <div className="icon-picker-grid" role="group" aria-label="Icon" style={{ color: tint }}>
                {WORKSPACE_ICON_NAMES.map((name, i) => {
                  const { icon: Icon, label } = WORKSPACE_ICONS[name];
                  return (
                    <div
                      key={name}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === chosenIndex}
                      aria-label={label}
                      title={label}
                      className={i === active ? 'icon-picker-option active' : 'icon-picker-option'}
                      onPointerMove={() => setActive(i)}
                      onClick={() => pick(i)}
                    >
                      <Icon className="icon-picker-glyph" aria-hidden="true" />
                      {i === chosenIndex ? <Check className="icon-picker-check" aria-hidden="true" /> : null}
                    </div>
                  );
                })}
              </div>
              <div className="icon-picker-colors" role="group" aria-label="Color">
                {PROJECT_COLORS.map((name, j) => {
                  const i = ICON_COUNT + j;
                  return (
                    <div
                      key={name}
                      id={optionId(i)}
                      role="option"
                      aria-selected={name === color}
                      aria-label={PROJECT_COLOR_LABEL[name]}
                      title={PROJECT_COLOR_LABEL[name]}
                      className={i === active ? 'icon-picker-dot-wrap active' : 'icon-picker-dot-wrap'}
                      onPointerMove={() => setActive(i)}
                      onClick={() => pick(i)}
                    >
                      <span className="icon-picker-dot" style={{ background: projectColorVar(name) }} />
                    </div>
                  );
                })}
              </div>
            </div>,
            host,
          )
        : null}
    </>
  );
}
