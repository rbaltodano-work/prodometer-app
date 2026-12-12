import { useRef, type KeyboardEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import { SegmentThumb } from './SegmentThumb';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  title?: string;
}

/**
 * A segmented switch between a few choices, in the same look as the theme switch. It is a
 * radio group: Tab reaches the chosen segment, and the arrow keys, Home and End move the choice.
 */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<SegmentedOption<T>>; onChange: (value: T) => void }) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(event: KeyboardEvent, index: number) {
    const moves: Partial<Record<string, number>> = { ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1, Home: 0, End: options.length - 1 };
    const target = moves[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const wrapped = (target + options.length) % options.length;
    const next = options[wrapped];
    if (!next) return;
    onChange(next.value);
    buttons.current[wrapped]?.focus();
  }

  return (
    <div className="segmented segmented-small" role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        const Icon = option.icon;
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(element) => void (buttons.current[index] = element)}
            type="button"
            role="radio"
            className="segment"
            aria-checked={checked}
            title={option.title}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {Icon ? <Icon className="segment-icon" aria-hidden="true" /> : null}
            <span>{option.label}</span>
          </button>
        );
      })}
      <SegmentThumb active={value} />
    </div>
  );
}
