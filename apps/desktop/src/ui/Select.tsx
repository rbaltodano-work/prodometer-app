// A dropdown field, in the company design system's pattern (`.select-trigger`, `.select-menu`,
// `.select-option`). It replaces the native <select>, whose pop-up list cannot be styled.
//
// The trigger shows the chosen option's icon and label and a chevron. The menu is a card of
// options, each with its icon (from ui/icons.ts) and a check on the chosen one. Focus stays on the trigger; the highlighted option is announced
// through aria-activedescendant (the ARIA "select-only combobox" pattern).
// Keyboard: arrows, Home and End move, typing jumps to a label, Enter or Space picks,
// Esc and Tab close.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, type LucideIcon } from 'lucide-react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** Lucide icon, shown before the label here and on the trigger when chosen. */
  icon?: LucideIcon;
  /** One dim line under the label. */
  note?: string;
  disabled?: boolean;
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

const GAP = 4; // between the trigger and the menu
const MARGIN = 8; // between the menu and the window's edge
const TYPEAHEAD_MS = 600;

export function Select<T extends string>({ value, options, onChange, placeholder, className, style, disabled, title, iconOnly, align = 'start', 'aria-label': ariaLabel }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [active, setActive] = useState(-1);
  const [host, setHost] = useState<Element | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const listId = useId();

  const chosenIndex = options.findIndex((o) => o.value === value);
  const chosen = chosenIndex >= 0 ? options[chosenIndex] : undefined;
  const showing = open && !leaving;

  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (!options[i]?.disabled) return i;
    return from;
  };
  const first = () => step(-1, 1);
  const last = () => step(options.length, -1);

  function show(at?: number) {
    if (disabled || options.length === 0) return;
    // Inside a modal <dialog> the menu must live in the dialog, or it would sit under it.
    setHost(triggerRef.current?.closest('dialog') ?? document.body);
    setLeaving(false);
    setOpen(true);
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

  function pick(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    close();
    if (option.value !== value) onChange(option.value);
  }

  /** Type-ahead: the next option whose label starts with what was typed. */
  function seek(key: string): number {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at < TYPEAHEAD_MS ? t.text + key.toLowerCase() : key.toLowerCase();
    t.at = now;
    const from = showing ? active : chosenIndex;
    const start = t.text.length === 1 ? from + 1 : Math.max(from, 0);
    for (let n = 0; n < options.length; n++) {
      const i = (((start + n) % options.length) + options.length) % options.length;
      const option = options[i];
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
        const i = seek(key);
        if (i >= 0) show(i);
      } else handled = false;
    } else if (key === 'ArrowDown') setActive(step(active, 1));
    else if (key === 'ArrowUp') setActive(step(active, -1));
    else if (key === 'Home') setActive(first());
    else if (key === 'End') setActive(last());
    else if (key === 'Enter' || key === ' ') pick(active);
    else if (key === 'Escape') close();
    else if (key === 'Tab') {
      close();
      handled = false;
    } else if (printable) {
      const i = seek(key);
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

  useLayoutEffect(() => {
    if (open) place();
  }, [open, host, options.length, place]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) close();
    };
    // Capture, so a control that stops its own pointer events still closes this menu.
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

  useEffect(() => {
    if (!showing || active < 0) return;
    menuRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [showing, active]);

  const optionId = (i: number) => `${listId}-${i}`;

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
        aria-activedescendant={showing && active >= 0 ? optionId(active) : undefined}
        onClick={() => (showing ? close() : show())}
        onKeyDown={onKeyDown}
        // Space activates a button on key up; the key down already handled it.
        onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
        // A pointer press here is not the start of a drag on a surrounding card.
        onPointerDown={(event) => event.stopPropagation()}
      >
        {chosen?.icon ? <chosen.icon className="select-icon" aria-hidden="true" /> : null}
        <span className={[chosen ? 'select-value' : 'select-value select-placeholder', iconOnly ? 'visually-hidden' : null].filter(Boolean).join(' ')}>
          {chosen?.label ?? placeholder ?? ''}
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
              // Focus stays on the trigger; events stay out of the trigger's surroundings.
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onAnimationEnd={(event) => {
                if (leaving && event.target === event.currentTarget) finish();
              }}
            >
              {options.map((option, i) => (
                <div
                  key={option.value}
                  id={optionId(i)}
                  data-index={i}
                  role="option"
                  aria-selected={i === chosenIndex}
                  aria-disabled={option.disabled || undefined}
                  className={i === active ? 'select-option active' : 'select-option'}
                  onPointerMove={() => !option.disabled && setActive(i)}
                  onClick={() => pick(i)}
                >
                  {option.icon ? <option.icon className="select-option-icon" aria-hidden="true" /> : null}
                  <span className="select-option-text">
                    {option.label}
                    {option.note ? <span className="select-option-note">{option.note}</span> : null}
                  </span>
                  {i === chosenIndex ? <Check className="select-option-check" aria-hidden="true" /> : <span className="select-option-check" />}
                </div>
              ))}
            </div>,
            host,
          )
        : null}
    </>
  );
}
