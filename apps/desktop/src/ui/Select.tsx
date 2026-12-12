// A dropdown field, in the company design system's pattern (`.select-trigger`, `.select-menu`,
// `.select-option`). It replaces the native <select>, whose pop-up list cannot be styled.
//
// The trigger shows the chosen option's icon and label and a chevron. The menu is a card of
// options, each with its icon (from ui/icons.ts) and a check on the chosen one. Focus stays on the trigger; the highlighted option is announced
// through aria-activedescendant (the ARIA "select-only combobox" pattern).
// Keyboard: arrows, Home and End move, typing jumps to a label, Enter or Space picks,
// Esc and Tab close.
//
// An option may hold a submenu: a few more options in a second card beside it (the garden
// background's weathers, for one). The option itself is never chosen; one of its submenu's
// is, and the trigger then reads "Option: Choice". The submenu opens when the pointer rests
// on its option, on a click, or with Right arrow, Enter or Space; Left arrow or Esc goes
// back to the first card.
//
// An option may also hold a panel: controls shown under it, in the menu, while it is the
// choice (the custom gradient's colors, for one). Picking such an option keeps the menu open
// and widens its swatch into a capsule. Tab moves focus into the panel and Esc brings it back
// to the trigger. Anything marked `data-menu-part` (a picker a panel opens beside the menu)
// counts as part of the menu, so a click in it does not close the menu.

import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** Lucide icon, shown before the label here and on the trigger when chosen. */
  icon?: LucideIcon;
  /** A CSS background (a color or gradient) shown as a small swatch in the menu, in place of the icon. */
  swatch?: string;
  /** One dim line under the label. */
  note?: string;
  disabled?: boolean;
  /** Options shown in a card beside this one. Choosing one of them is the choice; this option is never chosen itself. */
  submenu?: readonly SelectOption<T>[];
  /** Controls shown under this option while it is the choice; picking it keeps the menu open. */
  panel?: ReactNode;
  /** What the panel is, read out ("Custom gradient colors"). */
  panelLabel?: string;
}

interface SelectProps<T extends string> {
  value: string;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  /** Shown, dimmed, when no option has the current value. */
  placeholder?: string;
  'aria-label'?: string;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  /** Hover text on the trigger. */
  title?: string;
  /**
   * The trigger shows only the chosen option's icon, with no chevron; the label is still
   * read out. Give the field an `aria-label`.
   */
  iconOnly?: boolean;
  /** Which edge of the trigger the menu lines up with. */
  align?: 'start' | 'end';
}

const GAP = 4; // between the trigger and the menu, and between the menu and a submenu
const MARGIN = 8; // between the menu and the window's edge
const TYPEAHEAD_MS = 600;

/** The next option in `list` from `from` that can be picked, or `from` when there is none. */
function stepIn(list: readonly SelectOption[], from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < list.length; i += dir) if (!list[i]?.disabled) return i;
  return from;
}

/** What leads an option: its swatch (a capsule while it is the choice and has a panel), or its icon. */
function leadOf(option: SelectOption, chosen: boolean): ReactNode {
  if (option.swatch) return <span className={option.panel && chosen ? 'select-option-swatch wide' : 'select-option-swatch'} style={{ background: option.swatch }} aria-hidden="true" />;
  return option.icon ? <option.icon className="select-option-icon" aria-hidden="true" /> : null;
}

/**
 * The panel under an option that is the choice. Its controls take focus and pointer presses as
 * usual (the menu's cards keep focus on the trigger, which a panel must not); Esc in it goes back
 * to the trigger.
 */
function PanelOf({ option, onEscape }: { option: SelectOption; onEscape: () => void }) {
  return (
    <div
      className="select-panel"
      role="group"
      aria-label={option.panelLabel ?? option.label}
      onMouseDown={(event) => {
        // A press on the panel's background keeps focus where it is; one on a control focuses it.
        if (!(event.target as Element).closest('button, input, [tabindex]')) event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onEscape();
      }}
    >
      {option.panel}
    </div>
  );
}

export function Select<T extends string>({ value, options, onChange, placeholder, className, style, disabled, title, iconOnly, align = 'start', 'aria-label': ariaLabel }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [active, setActive] = useState(-1);
  /** The option whose submenu is open, and the highlighted option in it. */
  const [sub, setSub] = useState(-1);
  const [subActive, setSubActive] = useState(-1);
  const [host, setHost] = useState<Element | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const listId = useId();

  // The chosen option, or the option whose submenu holds the choice.
  const chosenIndex = options.findIndex((o) => o.value === value || !!o.submenu?.some((s) => s.value === value));
  const chosen = chosenIndex >= 0 ? options[chosenIndex] : undefined;
  const chosenLeaf = chosen?.submenu?.find((s) => s.value === value);
  const triggerLabel = chosen ? (chosenLeaf ? `${chosen.label}: ${chosenLeaf.label}` : chosen.label) : undefined;
  const subOptions = sub >= 0 ? options[sub]?.submenu : undefined;
  const showing = open && !leaving;

  const step = (from: number, dir: 1 | -1) => stepIn(options, from, dir);
  const first = () => step(-1, 1);
  const last = () => step(options.length, -1);

  function show(at?: number) {
    if (disabled || options.length === 0) return;
    // Inside a modal <dialog> the menu must live in the dialog, or it would sit under it.
    setHost(triggerRef.current?.closest('dialog') ?? document.body);
    setLeaving(false);
    setOpen(true);
    setSub(-1);
    setActive(at ?? (chosen && !chosen.disabled ? chosenIndex : first()));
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

  /** Opens option `index`'s submenu with its chosen option highlighted (or, from the keyboard, its first). */
  function openSub(index: number, highlight: 'chosen-or-first' | 'chosen' = 'chosen-or-first') {
    const list = options[index]?.submenu;
    if (!list) return;
    setActive(index);
    setSub(index);
    const at = list.findIndex((s) => s.value === value);
    setSubActive(at >= 0 ? at : highlight === 'chosen' ? -1 : stepIn(list, -1, 1));
  }

  function pick(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    if (option.submenu) {
      openSub(index);
      return;
    }
    if (!option.panel) close();
    if (option.value !== value) onChange(option.value);
  }

  function pickSub(index: number) {
    const option = subOptions?.[index];
    if (!option || option.disabled) return;
    if (!option.panel) close();
    if (option.value !== value) onChange(option.value);
  }

  /** Moves focus into the open panel in `card`, if it has one. */
  function enterPanel(card: HTMLElement | null): boolean {
    const target = card?.querySelector<HTMLElement>('.select-panel :is(button, input, [tabindex="0"]):not(:disabled)');
    if (!target) return false;
    target.focus();
    return true;
  }

  /** Type-ahead: the next option in `list` whose label starts with what was typed. */
  function seek(list: readonly SelectOption[], from: number, key: string): number {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at < TYPEAHEAD_MS ? t.text + key.toLowerCase() : key.toLowerCase();
    t.at = now;
    const start = t.text.length === 1 ? from + 1 : Math.max(from, 0);
    for (let n = 0; n < list.length; n++) {
      const i = (((start + n) % list.length) + list.length) % list.length;
      const option = list[i];
      if (option && !option.disabled && option.label.toLowerCase().startsWith(t.text)) return i;
    }
    return -1;
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const { key } = event;
    const printable = key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
    let handled = true;
    if (!showing) {
      if (key === 'ArrowDown' || key === 'Enter' || key === ' ') show();
      else if (key === 'ArrowUp') show(chosen ? undefined : last());
      else if (key === 'Home') show(first());
      else if (key === 'End') show(last());
      else if (printable) {
        const i = seek(options, chosenIndex, key);
        if (i >= 0) show(i);
      } else handled = false;
    } else if (subOptions) {
      // In the submenu: the same keys, within it; Left or Esc steps back out.
      if (key === 'ArrowDown') setSubActive(stepIn(subOptions, subActive, 1));
      else if (key === 'ArrowUp') setSubActive(stepIn(subOptions, subActive, -1));
      else if (key === 'Home') setSubActive(stepIn(subOptions, -1, 1));
      else if (key === 'End') setSubActive(stepIn(subOptions, subOptions.length, -1));
      else if (key === 'Enter' || key === ' ') pickSub(subActive);
      else if (key === 'ArrowLeft' || key === 'Escape') setSub(-1);
      else if (key === 'ArrowRight') {
        // Already there.
      } else if (key === 'Tab' && !event.shiftKey && enterPanel(subRef.current)) {
        // Into the chosen option's panel; the menu stays open.
      } else if (key === 'Tab') {
        close();
        handled = false;
      } else if (printable) {
        const i = seek(subOptions, subActive, key);
        if (i >= 0) setSubActive(i);
      } else handled = false;
    } else if (key === 'ArrowDown') setActive(step(active, 1));
    else if (key === 'ArrowUp') setActive(step(active, -1));
    else if (key === 'Home') setActive(first());
    else if (key === 'End') setActive(last());
    else if (key === 'Enter' || key === ' ') pick(active);
    else if (key === 'ArrowRight' && options[active]?.submenu) openSub(active);
    else if (key === 'Escape') close();
    else if (key === 'Tab' && !event.shiftKey && enterPanel(menuRef.current)) {
      // Into the chosen option's panel; the menu stays open.
    } else if (key === 'Tab') {
      close();
      handled = false;
    } else if (printable) {
      const i = seek(options, active, key);
      if (i >= 0) setActive(i);
    } else handled = false;
    if (handled) {
      // Keep the key from a surrounding dialog (Esc) or a draggable card.
      event.preventDefault();
      event.stopPropagation();
    }
  }

  // Place the menu under the trigger, or above it when there is more room there.
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const r = trigger.getBoundingClientRect();
    menu.style.setProperty('--trigger-width', `${r.width}px`);
    const below = window.innerHeight - r.bottom - GAP - MARGIN;
    const above = r.top - GAP - MARGIN;
    const up = menu.scrollHeight > below && above > below;
    menu.classList.toggle('up', up);
    menu.style.maxHeight = `${Math.max(up ? above : below, 0)}px`;
    menu.style.top = up ? 'auto' : `${r.bottom + GAP}px`;
    menu.style.bottom = up ? `${window.innerHeight - r.top + GAP}px` : 'auto';
    const width = menu.offsetWidth;
    const left = align === 'end' ? r.right - width : r.left;
    menu.style.left = `${Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN))}px`;
  }, [align]);

  // Place a submenu beside the menu, its first option level with the option that opened it:
  // to the right, or to the left when the right has no room.
  const placeSub = useCallback(() => {
    const menu = menuRef.current;
    const card = subRef.current;
    const row = menu?.querySelector(`[data-index="${sub}"]`);
    if (!menu || !card || !row) return;
    const m = menu.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const fitsRight = m.right + GAP + width <= window.innerWidth - MARGIN;
    card.classList.toggle('left', !fitsRight);
    card.style.left = `${fitsRight ? m.right + GAP : Math.max(MARGIN, m.left - GAP - width)}px`;
    const padTop = Number.parseFloat(getComputedStyle(card).paddingTop) || 0;
    card.style.top = `${Math.max(MARGIN, Math.min(r.top - padTop, window.innerHeight - height - MARGIN))}px`;
  }, [sub]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, host, options.length, place]);

  // Again when the choice changes: a panel may have opened or closed and changed the card's height.
  useLayoutEffect(() => {
    if (open && sub >= 0) placeSub();
  }, [open, sub, value, placeSub]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if ((target as Element).closest?.('[data-menu-part]')) return;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target) && !subRef.current?.contains(target)) close();
    };
    const replace = () => {
      place();
      placeSub();
    };
    // Capture, so a control that stops its own pointer events still closes this menu.
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', replace, true);
    window.addEventListener('resize', replace);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', replace, true);
      window.removeEventListener('resize', replace);
    };
  }, [open, close, place, placeSub]);

  // Under reduced motion no animation runs, so no animationend arrives: close on time.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(finish, 240);
    return () => window.clearTimeout(timer);
  }, [leaving, finish]);

  useEffect(() => {
    if (!showing || active < 0) return;
    menuRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [showing, active]);

  const optionId = (i: number) => `${listId}-${i}`;
  const subOptionId = (i: number) => `${listId}-sub-${i}`;
  const activeId = !showing ? undefined : subOptions && subActive >= 0 ? subOptionId(subActive) : active >= 0 ? optionId(active) : undefined;

  // Both cards: focus stays on the trigger; events stay out of the trigger's surroundings.
  const cardHandlers = {
    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
    onPointerDown: (event: React.PointerEvent) => event.stopPropagation(),
    onClick: (event: React.MouseEvent) => event.stopPropagation(),
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={['select', 'select-trigger', iconOnly ? 'select-icon-only' : null, className].filter(Boolean).join(' ')}
        style={style}
        disabled={disabled}
        title={title}
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={showing}
        aria-controls={showing ? listId : undefined}
        aria-activedescendant={activeId}
        onClick={() => (showing ? close() : show())}
        onKeyDown={onKeyDown}
        // Space activates a button on key up; the key down already handled it.
        onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
        // A pointer press here is not the start of a drag on a surrounding card.
        onPointerDown={(event) => event.stopPropagation()}
      >
        {chosen?.icon ? <chosen.icon className="select-icon" aria-hidden="true" /> : null}
        <span className={[chosen ? 'select-value' : 'select-value select-placeholder', iconOnly ? 'visually-hidden' : null].filter(Boolean).join(' ')}>
          {triggerLabel ?? placeholder ?? ''}
        </span>
        {iconOnly ? null : <ChevronDown className="select-chevron" aria-hidden="true" />}
      </button>
      {open && host
        ? createPortal(
            <div
              ref={menuRef}
              id={listId}
              className={leaving ? 'select-menu leaving' : 'select-menu'}
              role="listbox"
              aria-label={ariaLabel}
              {...cardHandlers}
              onAnimationEnd={(event) => {
                if (leaving && event.target === event.currentTarget) finish();
              }}
            >
              {options.map((option, i) => (
                <Fragment key={option.value}>
                  <div
                    id={optionId(i)}
                    data-index={i}
                    role="option"
                    aria-selected={i === chosenIndex}
                    aria-disabled={option.disabled || undefined}
                    aria-haspopup={option.submenu ? 'listbox' : undefined}
                    aria-expanded={option.submenu ? sub === i : undefined}
                    className={i === active ? 'select-option active' : 'select-option'}
                    onPointerMove={() => {
                      if (option.disabled) return;
                      setActive(i);
                      // Resting on an option with a submenu opens it; on any other, closes one.
                      if (option.submenu) {
                        if (sub !== i) openSub(i, 'chosen');
                      } else if (sub >= 0) setSub(-1);
                    }}
                    onClick={() => pick(i)}
                  >
                    {leadOf(option, option.value === value)}
                    <span className="select-option-text">
                      {option.label}
                      {option.note ? <span className="select-option-note">{option.note}</span> : null}
                    </span>
                    {option.submenu ? (
                      <ChevronRight className="select-option-chevron" aria-hidden="true" />
                    ) : i === chosenIndex ? (
                      <Check className="select-option-check" aria-hidden="true" />
                    ) : (
                      <span className="select-option-check" />
                    )}
                  </div>
                  {option.panel && option.value === value ? <PanelOf option={option} onEscape={() => triggerRef.current?.focus()} /> : null}
                </Fragment>
              ))}
            </div>,
            host,
          )
        : null}
      {open && host && subOptions
        ? createPortal(
            <div ref={subRef} className={leaving ? 'select-menu select-submenu leaving' : 'select-menu select-submenu'} role="listbox" aria-label={options[sub]?.label} {...cardHandlers}>
              {subOptions.map((option, i) => (
                <Fragment key={option.value}>
                  <div
                    id={subOptionId(i)}
                    role="option"
                    aria-selected={option.value === value}
                    aria-disabled={option.disabled || undefined}
                    className={i === subActive ? 'select-option active' : 'select-option'}
                    onPointerMove={() => !option.disabled && setSubActive(i)}
                    onClick={() => pickSub(i)}
                  >
                    {leadOf(option, option.value === value)}
                    <span className="select-option-text">
                      {option.label}
                      {option.note ? <span className="select-option-note">{option.note}</span> : null}
                    </span>
                    {option.value === value ? <Check className="select-option-check" aria-hidden="true" /> : <span className="select-option-check" />}
                  </div>
                  {option.panel && option.value === value ? <PanelOf option={option} onEscape={() => triggerRef.current?.focus()} /> : null}
                </Fragment>
              ))}
            </div>,
            host,
          )
        : null}
    </>
  );
}
