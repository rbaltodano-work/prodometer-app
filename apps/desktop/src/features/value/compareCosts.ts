// What a project costs, set beside what buying instead would cost.
//
// This only rearranges totals the backend already worked out (`getValueSummary`); it adds
// no rule of its own. Cost is the project's verified cost plus what is still projected,
// drawn as two parts so the estimate is never mistaken for money spent. The alternative is
// the project's vendor quotes and recurring vendor fees. Their difference is a projection
// against a quote: it is never added to a verified benefit. Currencies are kept apart.

import type { IsoDate, ValueSummary } from '../../domain/types';

export interface CostComparison {
  currency: string;
  costVerified: number;
  costProjected: number;
  /** Verified plus projected: what the project is expected to cost over the period. */
  cost: number;
  /** What buying instead would cost over the period, or null when no quote was entered. */
  alternative: number | null;
  /** Alternative minus cost: above zero the project is projected to cost less. Null without an alternative. */
  difference: number | null;
  /** The longer of the two bars, which sets the scale both are drawn against. */
  scaleMax: number;
}

export function compareCosts(summary: ValueSummary): CostComparison[] {
  const result: CostComparison[] = [];
  for (const [currency, totals] of Object.entries(summary.byCurrency)) {
    const cost = totals.costs.verified + totals.costs.projected;
    const alternative = totals.vendorReference > 0 ? totals.vendorReference : null;
    if (cost === 0 && alternative === null) continue;
    result.push({
      currency,
      costVerified: totals.costs.verified,
      costProjected: totals.costs.projected,
      cost,
      alternative,
      difference: alternative === null ? null : alternative - cost,
      scaleMax: Math.max(cost, alternative ?? 0),
    });
  }
  return result.sort((a, b) => a.currency.localeCompare(b.currency));
}

/** How many years the comparison covers, starting on 1 January of this year. */
export type ComparisonYears = 1 | 3 | 5;

export function comparisonPeriod(years: ComparisonYears, today: IsoDate): { start: IsoDate; end: IsoDate } {
  const year = Number(today.slice(0, 4));
  return { start: `${year}-01-01`, end: `${year + years - 1}-12-31` };
}
