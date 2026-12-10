// A project's cost set against what buying instead would cost, on its Overview tab. Two
// bars on one scale: the project's cost (verified, then what is still projected) and the
// alternative. The difference is labelled as a projection, because one side of it is
// always a quote.

import { useState } from 'react';
import { useLoad } from '../../app/client';
import { href } from '../../app/router';
import type { Id } from '../../domain/types';
import { ErrorNote, Loading, Section } from '../../ui/components';
import { formatMoney, todayIso } from '../../ui/format';
import { COMPARISON_YEARS_ICON } from '../../ui/icons';
import { Select } from '../../ui/Select';
import { Ticker } from '../../ui/Ticker';
import { compareCosts, comparisonPeriod, type ComparisonYears, type CostComparison } from './compareCosts';

const COMPARISON_YEARS_LABEL: Record<ComparisonYears, string> = { 1: 'This year', 3: 'Over 3 years', 5: 'Over 5 years' };
const PERIOD_OPTIONS = ([1, 3, 5] as const).map((years) => ({ value: String(years) as `${ComparisonYears}`, label: COMPARISON_YEARS_LABEL[years], icon: COMPARISON_YEARS_ICON[years] }));

export function CostComparisonSection({ projectId }: { projectId: Id }) {
  const [years, setYears] = useState<ComparisonYears>(1);
  const today = todayIso();
  const period = comparisonPeriod(years, today);
  const summary = useLoad(['value-summary', projectId, period.start, period.end], (c) => c.getValueSummary({ projectId, ...period }), { keepPrevious: true });
  const comparisons = summary.data ? compareCosts(summary.data) : [];
  const metrics = href(`/projects/${projectId}/metrics`);

  return (
    <Section
      title="Cost against alternative"
      actions={<Select className="section-select" aria-label="Period compared" value={String(years)} options={PERIOD_OPTIONS} onChange={(value) => setYears(Number(value) as ComparisonYears)} />}
      note={
        <>
          From 1 January {today.slice(0, 4)}. Cost is what the project has cost with evidence plus what is still projected; the alternative is its vendor quotes and recurring vendor
          fees. The difference is a projection against a quote, not money saved, and is kept apart from verified benefit. Amounts are rounded to whole units. The figures are on the{' '}
          <a className="link" href={metrics}>Metrics tab</a>.
        </>
      }
    >
      <ErrorNote error={summary.error} />
      {summary.isPending ? <Loading what="costs" /> : null}
      {summary.data && comparisons.length === 0 ? (
        <div className="empty">
          No cost or alternative entered yet. Add what the project costs, and what buying instead would cost, on the <a className="link" href={metrics}>Metrics tab</a>.
        </div>
      ) : null}
      {comparisons.length > 0 ? (
        <div className="cost-compare">
          {comparisons.map((comparison) => (
            <CurrencyComparison key={comparison.currency} comparison={comparison} showCurrency={comparisons.length > 1} />
          ))}
        </div>
      ) : null}
    </Section>
  );
}

const share = (amount: number, scaleMax: number) => (scaleMax > 0 ? (amount / scaleMax) * 100 : 0);

function CurrencyComparison({ comparison: c, showCurrency }: { comparison: CostComparison; showCurrency: boolean }) {
  // Rounded to whole units: a yearly increase compounds into cents, which only add noise here.
  const money = (n: number) => formatMoney(Math.round(n / 100) * 100, c.currency);
  const saves = c.difference !== null && c.difference >= 0;
  return (
    <div className="cost-compare-group">
      {showCurrency ? <h3 className="cost-compare-currency">{c.currency}</h3> : null}
      {c.difference !== null && c.alternative !== null ? (
        <div className="figures figures-3">
          <div className="figure">
            <div className="figure-label">{saves ? 'Projected saving against the alternative' : 'Projected extra cost against the alternative'}</div>
            <div className={saves ? 'figure-value cost-compare-saving' : 'figure-value cost-compare-extra'}>
              <Ticker value={Math.abs(c.difference)} format={money} />
            </div>
            <div className="figure-sub">{saves ? 'Building costs less than buying' : 'Building costs more than buying'}</div>
          </div>
          <div className="figure">
            <div className="figure-label">Expected cost</div>
            <div className="figure-value"><Ticker value={c.cost} format={money} /></div>
            <div className="figure-sub">{money(c.costVerified)} verified, {money(c.costProjected)} projected</div>
          </div>
          <div className="figure">
            <div className="figure-label">Alternative</div>
            <div className="figure-value"><Ticker value={c.alternative} format={money} /></div>
            <div className="figure-sub">Vendor quotes and fees</div>
          </div>
        </div>
      ) : (
        <div className="note">No alternative entered yet, so there is nothing to compare the cost against. Add a vendor quote or a recurring vendor fee on the Metrics tab.</div>
      )}

      <ul className="cost-legend" aria-label="Key">
        <li><span className="cost-swatch cost-swatch-verified" aria-hidden="true" />Cost, verified</li>
        <li><span className="cost-swatch cost-swatch-projected" aria-hidden="true" />Cost, still projected</li>
        <li><span className="cost-swatch cost-swatch-alternative" aria-hidden="true" />Alternative</li>
      </ul>

      <dl className="cost-bars">
        <div className="cost-bar-row" title={`Cost ${money(c.cost)}: ${money(c.costVerified)} verified, ${money(c.costProjected)} projected`}>
          <dt>This project</dt>
          <dd className="cost-bar-line" aria-hidden="true">
            {c.costVerified > 0 ? <span className="cost-bar cost-bar-verified" style={{ width: `${share(c.costVerified, c.scaleMax)}%` }} /> : null}
            {c.costProjected > 0 ? <span className="cost-bar cost-bar-projected" style={{ width: `${share(c.costProjected, c.scaleMax)}%` }} /> : null}
          </dd>
          <dd className="cost-bar-value"><Ticker value={c.cost} format={money} /></dd>
        </div>
        <div className="cost-bar-row" title={c.alternative === null ? 'No alternative entered' : `Alternative ${money(c.alternative)}`}>
          <dt>Alternative</dt>
          <dd className="cost-bar-line" aria-hidden="true">
            {c.alternative !== null ? <span className="cost-bar cost-bar-alternative" style={{ width: `${share(c.alternative, c.scaleMax)}%` }} /> : null}
          </dd>
          <dd className="cost-bar-value muted">{c.alternative === null ? 'None entered' : <Ticker value={c.alternative} format={money} />}</dd>
        </div>
      </dl>
    </div>
  );
}
