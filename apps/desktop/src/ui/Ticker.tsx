// A number that rolls to its new value, like a ticker board: digits scroll up when the
// value rises and down when it falls. Only the characters that changed move.
//
// The real text is always a single text node, so selection, copying, screen readers and
// tests read the value exactly as before. While a change rolls, that text is painted
// transparent and an aria-hidden layer on top draws the moving characters from data
// attributes (CSS generated content), which adds nothing to the text of the page.
//
// The first render never rolls: a number rolls only when it changes while on screen.

import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

type Roll = { id: number; from: string; to: string; up: boolean };

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function Ticker({ value, format = String, className }: { value: number; format?: (value: number) => string; className?: string }) {
  const text = format(value);
  const shown = useRef({ value, text });
  const counter = useRef(0);
  const [roll, setRoll] = useState<Roll | null>(null);

  // A layout effect, so the roll starts in the same frame as the new value is painted.
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { value, text };
    if (before.text === text) return;
    if (reducedMotion()) {
      setRoll(null);
      return;
    }
    counter.current += 1;
    setRoll({ id: counter.current, from: before.text, to: text, up: value >= before.value });
  }, [value, text]);

  const classes = ['ticker', roll ? 'ticker-rolling' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <span className={classes}>
      <span className="ticker-text">{text}</span>
      {roll ? <RollLayer key={roll.id} roll={roll} onDone={() => setRoll((current) => (current?.id === roll.id ? null : current))} /> : null}
    </span>
  );
}

function RollLayer({ roll, onDone }: { roll: Roll; onDone: () => void }) {
  // Characters are matched from the right, so units stay under units as a number grows.
  const length = Math.max(roll.from.length, roll.to.length);
  const cells: { from: string; to: string; place: number }[] = [];
  for (let place = length - 1; place >= 0; place -= 1) {
    cells.push({ from: roll.from[roll.from.length - 1 - place] ?? '', to: roll.to[roll.to.length - 1 - place] ?? '', place });
  }
  const moving = cells.filter((cell) => cell.from !== cell.to).length;
  const rolled = useRef(0);

  return (
    <span
      className={roll.up ? 'ticker-layer ticker-up' : 'ticker-layer ticker-down'}
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (!(event.target instanceof Element) || !event.target.classList.contains('ticker-in')) return;
        rolled.current += 1;
        if (rolled.current >= moving) onDone();
      }}
    >
      {cells.map((cell) =>
        cell.from === cell.to ? (
          <span key={cell.place} className="ticker-cell" data-char={cell.to} />
        ) : (
          // Lower places move first, so a change ripples outward from the units.
          <span key={cell.place} className={cell.to === '' ? 'ticker-cell ticker-cell-gone' : 'ticker-cell'} style={{ '--ticker-step': cell.place } as CSSProperties}>
            <span className="ticker-out" data-char={cell.from} />
            <span className="ticker-in" data-char={cell.to} />
          </span>
        ),
      )}
    </span>
  );
}

/** "3 projects", with the number rolling and the noun agreeing with it. */
export function CountOf({ count, one, many = `${one}s` }: { count: number; one: string; many?: string }) {
  return (
    <>
      <Ticker value={count} /> {count === 1 ? one : many}
    </>
  );
}
