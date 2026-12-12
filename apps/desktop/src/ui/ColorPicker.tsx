// A color picker in the app's own style, in place of the browser's (which on Windows opens
// the system dialog and talks in RGB). A square for saturation and brightness, a bar for
// hue, and a hex field. Every change is reported as "#rrggbb".
//
// Keyboard: the square is one slider (arrows: Left and Right for saturation, Up and Down for
// brightness), the bar another (Left and Right); Shift moves ten times as far. The hex field
// takes "#rrggbb", "rrggbb" or "#rgb" and applies once what is typed is a whole color.

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { hexToHsv, hsvToHex, normalizeHex, type Hsv } from './color';

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const percent = (n: number) => `${Math.round(n * 100)}%`;

/** Follows a pointer pressed on `element` until it is let go, calling `at` with where it is (0–1 across and down). */
function track(event: PointerEvent<HTMLElement>, at: (x: number, y: number) => void) {
  const element = event.currentTarget;
  const report = (clientX: number, clientY: number) => {
    const r = element.getBoundingClientRect();
    at(clamp01((clientX - r.left) / r.width), clamp01((clientY - r.top) / r.height));
  };
  element.setPointerCapture?.(event.pointerId);
  element.focus();
  report(event.clientX, event.clientY);
  const move = (e: globalThis.PointerEvent) => report(e.clientX, e.clientY);
  const up = () => {
    element.removeEventListener('pointermove', move);
    element.removeEventListener('pointerup', up);
    element.removeEventListener('pointercancel', up);
  };
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', up);
}

export function ColorPicker({ value, onChange, label }: { value: string; onChange: (hex: string) => void; label: string }) {
  // Kept as hue, saturation and brightness, so the hue holds while the color is grey or black.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const [text, setText] = useState(value);
  const hexId = useId();
  const reported = useRef(value);

  // A change from outside (Start again, say) resets the picker; its own changes do not.
  useEffect(() => {
    if (value === reported.current) return;
    reported.current = value;
    setHsv(hexToHsv(value));
    setText(value);
  }, [value]);

  const apply = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setText(hex);
    if (hex !== reported.current) {
      reported.current = hex;
      onChange(hex);
    }
  };

  const onAreaKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    apply({ ...hsv, s: clamp01(hsv.s + move[0]), v: clamp01(hsv.v + move[1]) });
  };

  const onHueKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, number> = {
      ArrowLeft: -step,
      ArrowDown: -step,
      ArrowRight: step,
      ArrowUp: step,
    };
    let h = hsv.h;
    if (event.key in moves) h = Math.min(360, Math.max(0, h + moves[event.key]!));
    else if (event.key === 'Home') h = 0;
    else if (event.key === 'End') h = 360;
    else return;
    event.preventDefault();
    apply({ ...hsv, h });
  };

  const valid = normalizeHex(text);

  return (
    <div className="color-picker" role="group" aria-label={label} style={{ '--picker-hue': hsv.h } as CSSProperties}>
      <div
        className="color-picker-area"
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`Saturation ${percent(hsv.s)}, brightness ${percent(hsv.v)}`}
        onKeyDown={onAreaKey}
        onPointerDown={(event) => track(event, (x, y) => apply({ ...hsv, s: x, v: 1 - y }))}
      >
        <span
          className="color-picker-thumb"
          style={{
            left: percent(hsv.s),
            top: percent(1 - hsv.v),
            background: hsvToHex(hsv),
          }}
        />
      </div>
      <div
        className="color-picker-hue"
        role="slider"
        tabIndex={0}
        aria-label="Hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        aria-valuetext={`${Math.round(hsv.h)} degrees`}
        onKeyDown={onHueKey}
        onPointerDown={(event) => track(event, (x) => apply({ ...hsv, h: x * 360 }))}
      >
        <span className="color-picker-thumb" style={{ left: percent(hsv.h / 360) }} />
      </div>
      <div className="color-picker-hex">
        <label htmlFor={hexId}>Hex</label>
        <input
          id={hexId}
          className="input"
          value={text}
          spellCheck={false}
          autoComplete="off"
          maxLength={7}
          aria-invalid={valid ? undefined : true}
          onChange={(event) => {
            setText(event.target.value);
            const hex = normalizeHex(event.target.value);
            if (hex && hex.length === 7 && event.target.value.replace('#', '').length === 6) apply(hexToHsv(hex));
          }}
          onBlur={() => setText(reported.current)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (valid) apply(hexToHsv(valid));
            else setText(reported.current);
          }}
        />
      </div>
    </div>
  );
}
