// "Good morning, Ryan" at the top of the Overview. The name is a field drawn as plain text:
// clicking it puts the cursor where you clicked, and you type. Enter or leaving it saves;
// Escape puts the name back. It is reached with Tab like any field. The same name is in
// Settings, under Appearance.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { DISPLAY_NAME_MAX, greetingFor, useDisplayName } from '../../app/displayName';

/** The hour now, checked once a minute so the greeting changes when the time of day does. */
function useHour(): number {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const timer = setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return hour;
}

export function Greeting() {
  const hour = useHour();
  const [name, saveName] = useDisplayName();
  // While the field has focus it shows what is being typed; otherwise the saved name.
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const value = draft ?? name;

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // Keeps Escape from also closing anything behind the page.
      event.stopPropagation();
      cancelled.current = true;
      event.currentTarget.blur();
    }
  }

  return (
    <p className="greeting">
      {greetingFor(hour)},{' '}
      <input
        className="greeting-name"
        aria-label="Your name"
        title="Your name: click to change it"
        placeholder="your name"
        value={value}
        maxLength={DISPLAY_NAME_MAX}
        size={Math.max(value.length, 1)}
        spellCheck={false}
        autoComplete="off"
        onFocus={() => setDraft(name)}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (!cancelled.current && draft !== null) saveName(draft);
          cancelled.current = false;
          setDraft(null);
        }}
      />
    </p>
  );
}
