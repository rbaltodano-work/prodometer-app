// The colors of a board's custom gradient (app/boardBackground.ts), edited in the background
// menu: a panel under Custom while it is the choice (ui/Select.tsx shows it). Two to six colors,
// blended in the order listed. Clicking a color opens the picker (ui/ColorPicker.tsx) beside
// the menu, to its left, so the two do not overlap. Every change is saved at once and the
// background follows it.
//
// Keyboard: Tab from the menu enters the panel; Enter or Space on a color opens its picker and
// moves focus into it; Esc closes the picker (back to the color) and then the panel (back to the
// menu).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, RotateCcw, X } from 'lucide-react';
import { CUSTOM_COLORS_MAX, CUSTOM_COLORS_MIN, DEFAULT_CUSTOM_COLORS } from '../../app/boardBackground';
import { ColorPicker } from '../../ui/ColorPicker';

const GAP = 4; // between the menu and the picker, as between the menu and a submenu
const MARGIN = 8; // between the picker and the window's edge

export function GradientColors({ colors, onChange }: { colors: readonly string[]; onChange: (colors: readonly string[]) => void }) {
  /** The color whose picker is open, and where the picker lives (the menu's own host). */
  const [editing, setEditing] = useState<number | null>(null);
  const [host, setHost] = useState<Element | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const open = editing !== null && editing < colors.length ? editing : null;

  function toggle(index: number) {
    if (open === index) {
      setEditing(null);
      return;
    }
    setHost(buttons.current[index]?.closest('dialog') ?? document.body);
    setEditing(index);
  }

  function closePicker(focusBack: boolean) {
    const index = open;
    setEditing(null);
    if (focusBack && index !== null) buttons.current[index]?.focus();
  }

  // The picker sits to the left of the menu card, level with its color; to the right when the
  // left has no room.
  useLayoutEffect(() => {
    if (open === null) return;
    const place = () => {
      const picker = pickerRef.current;
      const button = buttons.current[open];
      const card = button?.closest('.select-menu');
      if (!picker || !button || !card) return;
      const c = card.getBoundingClientRect();
      const b = button.getBoundingClientRect();
      const width = picker.offsetWidth;
      const height = picker.offsetHeight;
      const left = c.left - GAP - width >= MARGIN ? c.left - GAP - width : Math.min(c.right + GAP, window.innerWidth - width - MARGIN);
      picker.style.left = `${left}px`;
      picker.style.top = `${Math.max(MARGIN, Math.min(b.top - MARGIN, window.innerHeight - height - MARGIN))}px`;
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, colors.length, host]);

  // Opening the picker moves focus into it (it lives at the end of the page, out of Tab's way); Esc brings it back.
  useEffect(() => {
    if (open !== null) pickerRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }, [open]);

  // A press outside the picker and the panel closes the picker (the menu decides for itself).
  useEffect(() => {
    if (open === null) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!pickerRef.current?.contains(target) && !panelRef.current?.contains(target)) setEditing(null);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);

  const setAt = (index: number, color: string) => onChange(colors.map((c, i) => (i === index ? color : c)));

  return (
    <div className="gradient-colors" ref={panelRef}>
      <p className="gradient-colors-note">Blended in this order.</p>
      <ul className="gradient-colors-list">
        {colors.map((color, index) => (
          <li key={index} className="gradient-colors-row">
            <button
              ref={(element) => {
                buttons.current[index] = element;
              }}
              type="button"
              className={open === index ? 'gradient-colors-color active' : 'gradient-colors-color'}
              aria-label={`Color ${index + 1} of ${colors.length}, ${color}`}
              aria-expanded={open === index}
              onClick={() => toggle(index)}
            >
              <span className="gradient-colors-swatch" style={{ background: color }} aria-hidden="true" />
              <span className="gradient-colors-hex">{color}</span>
            </button>
            <button
              type="button"
              className="icon-button icon-button-small gradient-colors-remove"
              aria-label={`Remove color ${index + 1}`}
              title={colors.length <= CUSTOM_COLORS_MIN ? `A gradient needs at least ${CUSTOM_COLORS_MIN} colors` : `Remove color ${index + 1}`}
              disabled={colors.length <= CUSTOM_COLORS_MIN}
              onClick={() => {
                if (open !== null && open >= index) setEditing(null);
                onChange(colors.filter((_, i) => i !== index));
              }}
            >
              <X aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="gradient-colors-actions">
        <button
          type="button"
          className="button button-quiet button-small"
          disabled={colors.length >= CUSTOM_COLORS_MAX}
          onClick={() => onChange([...colors, colors[colors.length - 1] ?? DEFAULT_CUSTOM_COLORS[0]!])}
        >
          <Plus className="button-icon" aria-hidden="true" />
          Add color
        </button>
        <button
          type="button"
          className="button button-quiet button-small"
          onClick={() => {
            setEditing(null);
            onChange(DEFAULT_CUSTOM_COLORS);
          }}
        >
          <RotateCcw className="button-icon" aria-hidden="true" />
          Start again
        </button>
      </div>
      {open !== null && host
        ? createPortal(
            <div
              ref={pickerRef}
              className="gradient-colors-picker"
              data-menu-part=""
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                closePicker(true);
              }}
            >
              <ColorPicker label={`Color ${open + 1}`} value={colors[open]!} onChange={(hex) => setAt(open, hex)} />
            </div>,
            host,
          )
        : null}
    </div>
  );
}
