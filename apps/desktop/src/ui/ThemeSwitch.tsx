import { useRef, type KeyboardEvent } from 'react';
import type { ThemeChoice } from '../app/theme';
import { THEME_ICON } from './icons';
import { SegmentThumb } from './SegmentThumb';

const CHOICES: Array<{ value: ThemeChoice; label: string; title?: string }> = [
  { value: 'system', label: 'System', title: 'Follow the system' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];


/**
 * A segmented switch between the three theme choices. It is a radio group: Tab reaches
 * the chosen segment, and the arrow keys, Home and End move the choice.
 */
export function ThemeSwitch({ value, onChange, label = 'Theme' }: { value: ThemeChoice; onChange: (choice: ThemeChoice) => void; label?: string }) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  function choose(index: number) {
    const wrapped = (index + CHOICES.length) % CHOICES.length;
    const next = CHOICES[wrapped];
    if (!next) return;
    onChange(next.value);
    buttons.current[wrapped]?.focus();
  }

  function onKeyDown(event: KeyboardEvent, index: number) {
    const moves: Partial<Record<string, number>> = { ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1, Home: 0, End: CHOICES.length - 1 };
    const target = moves[event.key];
    if (target === undefined) return;
    event.preventDefault();
    choose(target);
  }

  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {CHOICES.map((choice, index) => {
        const Icon = THEME_ICON[choice.value];
        const checked = choice.value === value;
        return (
          <button
            key={choice.value}
            ref={(element) => void (buttons.current[index] = element)}
            type="button"
            role="radio"
            className="segment"
            aria-checked={checked}
            title={choice.title}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(choice.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <Icon className="segment-icon" aria-hidden="true" />
            <span>{choice.label}</span>
          </button>
        );
      })}
      <SegmentThumb active={value} />
    </div>
  );
}
