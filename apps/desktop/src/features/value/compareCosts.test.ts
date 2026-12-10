import { describe, expect, it } from 'vitest';
import type { CurrencySummary, ValueSummary } from '../../domain/types';
import { compareCosts, comparisonPeriod } from './compareCosts';

function totals(costVerified: number, costProjected: number, vendorReference: number): CurrencySummary {
  const zero = { projected: 0, verified: 0 };
  return { savings: zero, costAvoidance: zero, revenue: zero, costs: { verified: costVerified, projected: costProjected }, vendorReference, projectedBenefit: 0, verifiedBenefit: 0 };
}

function summary(byCurrency: Record<string, CurrencySummary>): ValueSummary {
  return { horizon: { start: '2026-01-01', end: '2026-12-31' }, byCurrency, hoursSavedHundredths: { projected: 0, verified: 0 }, operationalImprovements: 0, entryCount: 1 };
}

describe('compareCosts', () => {
  it('sets the cost, verified and projected, beside the alternative', () => {
    expect(compareCosts(summary({ USD: totals(5_000, 20_000, 100_000) }))).toEqual([
      { currency: 'USD', costVerified: 5_000, costProjected: 20_000, cost: 25_000, alternative: 100_000, difference: 75_000, scaleMax: 100_000 },
    ]);
  });

  it('gives a negative difference when building costs more', () => {
    const [usd] = compareCosts(summary({ USD: totals(40_000, 0, 25_000) }));
    expect([usd?.difference, usd?.scaleMax]).toEqual([-15_000, 40_000]);
  });

  it('has no difference without an alternative', () => {
    const [usd] = compareCosts(summary({ USD: totals(0, 30_000, 0) }));
    expect([usd?.alternative, usd?.difference]).toEqual([null, null]);
  });

  it('keeps currencies apart and leaves out one with neither cost nor alternative', () => {
    const benefitOnly = { ...totals(0, 0, 0), projectedBenefit: 500 };
    const result = compareCosts(summary({ USD: totals(1, 0, 10), EUR: totals(5, 0, 2), GBP: benefitOnly }));
    expect(result.map((c) => [c.currency, c.difference])).toEqual([
      ['EUR', -3],
      ['USD', 9],
    ]);
  });
});

describe('comparisonPeriod', () => {
  it('starts on 1 January of this year and runs whole years', () => {
    expect(comparisonPeriod(1, '2026-12-10')).toEqual({ start: '2026-01-01', end: '2026-12-31' });
    expect(comparisonPeriod(5, '2026-12-10')).toEqual({ start: '2026-01-01', end: '2030-12-31' });
  });
});
