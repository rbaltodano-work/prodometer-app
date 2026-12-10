// Numbered circles for what is holding a project up, in the status colours used everywhere
// else: red for blocked tasks, orange for overdue ones (as on a task card's badges).
//
// The circles sit in a row, each tucked 8px under the next, in a fixed order by colour:
// orange first, red last, so the most serious is on top. A circle that another overlaps is
// widened on its covered side, so its number stays in view. Styles: base.css, "Status dots".

import type { ProjectSummary } from '../domain/types';
import { plural } from './format';
import { Ticker } from './Ticker';

export type StatusDotTone = 'attention' | 'blocked';

export interface StatusDot {
  tone: StatusDotTone;
  count: number;
  /** Read out in place of the number, such as "2 blocked tasks". */
  label: string;
}

/** Left to right; the last is drawn on top. */
const TONE_ORDER: Record<StatusDotTone, number> = { attention: 0, blocked: 1 };

/** The circles for a project: only what it has, in colour order. */
export function projectStatusDots(summary: Pick<ProjectSummary, 'blocked' | 'overdue'>): StatusDot[] {
  const dots: StatusDot[] = [
    { tone: 'blocked', count: summary.blocked, label: plural(summary.blocked, 'blocked task') },
    { tone: 'attention', count: summary.overdue, label: plural(summary.overdue, 'overdue task') },
  ];
  return dots.filter((dot) => dot.count > 0).sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
}

/** Nothing at all when there are no dots. */
export function StatusDots({ dots, className }: { dots: StatusDot[]; className?: string }) {
  if (dots.length === 0) return null;
  return (
    <span className={['status-dots', className].filter(Boolean).join(' ')}>
      {dots.map((dot) => (
        <span key={dot.tone} className={`status-dot status-dot-${dot.tone}`} title={dot.label}>
          <span aria-hidden="true">
            <Ticker value={dot.count} format={(n) => (n > 99 ? '99+' : String(n))} />
          </span>
          <span className="visually-hidden">{dot.label}</span>
        </span>
      ))}
    </span>
  );
}
