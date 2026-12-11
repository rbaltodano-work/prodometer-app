// Business value for one project.
//
// Two things are never blurred here. A projected figure is an estimate; a verified
// figure has evidence written against it. They are shown side by side and never added.
// A vendor quote is what buying instead would cost: a comparison, not a saving.

import { useState, type FormEvent, type ReactNode } from 'react';
import { useAct, useLoad } from '../../app/client';
import { VALUE_CATEGORIES, type Cadence, type Certainty, type Id, type ValueCategory, type ValueEntry, type ValueSummary } from '../../domain/types';
import type { ValueEntryInput } from '../../services/client';
import { Dialog, ErrorNote, Field, Loading, Section, fieldError } from '../../ui/components';
import { CADENCE_LABEL, VALUE_CATEGORY_LABEL, formatDate, formatHours, formatMoney, parseMoney, todayIso } from '../../ui/format';
import { Select } from '../../ui/Select';
import { CADENCE_ICON, CERTAINTY_ICON, VALUE_CATEGORY_ICON, enumOptions } from '../../ui/icons';
import { DateRangePicker } from '../../ui/DatePicker';
import { CountOf, Ticker } from '../../ui/Ticker';

export function ValueFigures({ summary }: { summary: ValueSummary }) {
  const currencies = Object.entries(summary.byCurrency);
  const hours = summary.hoursSavedHundredths;
  if (currencies.length === 0 && hours.projected === 0 && hours.verified === 0 && summary.operationalImprovements === 0) {
    return <div className="empty">No figures entered for this period.</div>;
  }
  return (
    <>
      {currencies.map(([currency, totals]) => (
        <div className="figures figures-4" key={currency}>
          <div>
            <div className="figure-label">Verified benefit</div>
            <div className="figure-value"><Ticker value={totals.verifiedBenefit} format={(n) => formatMoney(n, currency)} /></div>
            <div className="figure-sub">With evidence</div>
          </div>
          <div>
            <div className="figure-label">Projected benefit</div>
            <div className="figure-value"><Ticker value={totals.projectedBenefit} format={(n) => formatMoney(n, currency)} /></div>
            <div className="figure-sub">Estimate, not verified</div>
          </div>
          <div>
            <div className="figure-label">Cost, verified</div>
            <div className="figure-value"><Ticker value={totals.costs.verified} format={(n) => formatMoney(n, currency)} /></div>
            <div className="figure-sub">{totals.costs.projected > 0 ? <><Ticker value={totals.costs.projected} format={(n) => formatMoney(n, currency)} /> more projected</> : 'No projected cost'}</div>
          </div>
          <div>
            <div className="figure-label">Vendor alternative</div>
            <div className="figure-value"><Ticker value={totals.vendorReference} format={(n) => formatMoney(n, currency)} /></div>
            <div className="figure-sub">Quote, for reference</div>
          </div>
        </div>
      ))}
      {hours.projected > 0 || hours.verified > 0 || summary.operationalImprovements > 0 ? (
        <div className="figures figures-4">
          <div>
            <div className="figure-label">Hours saved, verified</div>
            <div className="figure-value"><Ticker value={hours.verified} format={formatHours} /></div>
          </div>
          <div>
            <div className="figure-label">Hours saved, projected</div>
            <div className="figure-value"><Ticker value={hours.projected} format={formatHours} /></div>
          </div>
          <div>
            <div className="figure-label">Operational improvements</div>
            <div className="figure-value"><Ticker value={summary.operationalImprovements} /></div>
            <div className="figure-sub">Described, not priced</div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function entryAmount(entry: ValueEntry): ReactNode {
  if (entry.category === 'hours_saved') return entry.hoursHundredths === null ? '—' : <Ticker value={entry.hoursHundredths} format={formatHours} />;
  if (entry.amountMinor === null) return '—';
  const currency = entry.currency;
  return <Ticker value={entry.amountMinor} format={(n) => formatMoney(n, currency)} />;
}

function EntryDialog({ projectId, entry, onClose }: { projectId: Id; entry?: ValueEntry; onClose: () => void }) {
  const act = useAct();
  const [category, setCategory] = useState<ValueCategory>(entry?.category ?? 'savings');
  const [certainty, setCertainty] = useState<Certainty>(entry?.certainty ?? 'projected');
  const [label, setLabel] = useState(entry?.label ?? '');
  const [amount, setAmount] = useState(entry?.amountMinor != null ? (entry.amountMinor / 100).toString() : '');
  const [hours, setHours] = useState(entry?.hoursHundredths != null ? (entry.hoursHundredths / 100).toString() : '');
  const [currency, setCurrency] = useState(entry?.currency ?? 'USD');
  const [cadence, setCadence] = useState<Cadence>(entry?.cadence ?? 'one_time');
  const [escalation, setEscalation] = useState(entry ? (entry.escalationBps / 100).toString() : '0');
  const [periodStart, setPeriodStart] = useState(entry?.periodStart ?? '');
  const [periodEnd, setPeriodEnd] = useState(entry?.periodEnd ?? '');
  const [assumptions, setAssumptions] = useState(entry?.assumptions ?? '');
  const [source, setSource] = useState(entry?.source ?? '');
  const [evidence, setEvidence] = useState(entry?.evidence ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  const isHours = category === 'hours_saved';
  const isQualitative = category === 'operational_improvement';

  function submit(event: FormEvent) {
    event.preventDefault();
    setLocalError(null);
    let amountMinor: number | null = null;
    let hoursHundredths: number | null = null;
    if (isHours) {
      const parsed = Number(hours);
      if (!hours.trim() || !Number.isFinite(parsed) || parsed < 0) return setLocalError('Enter the hours as a number, such as 12.5.');
      hoursHundredths = Math.round(parsed * 100);
    } else if (!isQualitative) {
      amountMinor = parseMoney(amount);
      if (amountMinor === null) return setLocalError('Enter the amount as a number with at most two decimals, such as 1200 or 1200.50.');
    }
    const escalationPct = Number(escalation || '0');
    if (!Number.isFinite(escalationPct)) return setLocalError('Enter the yearly increase as a percentage, such as 3.');
    const input: ValueEntryInput = {
      projectId, category, certainty, label, amountMinor, hoursHundredths, currency: currency.trim().toUpperCase(), cadence,
      escalationBps: Math.round(escalationPct * 100), periodStart: periodStart || null, periodEnd: periodEnd || null, assumptions, source, evidence,
    };
    void act.run((c) => (entry ? c.updateValueEntry(entry.id, input) : c.createValueEntry(input)), onClose);
  }

  return (
    <Dialog title={entry ? 'Edit figure' : 'Add a figure'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <div className="form-row">
          <Field label="What it is">
            <Select value={category} options={enumOptions(VALUE_CATEGORIES, VALUE_CATEGORY_LABEL, VALUE_CATEGORY_ICON)} onChange={setCategory} />
          </Field>
          <Field label="How sure">
            <Select<Certainty>
              value={certainty}
              options={[
                { value: 'projected', label: 'Projected', note: 'An estimate', icon: CERTAINTY_ICON.projected },
                { value: 'verified', label: 'Verified', note: 'There is evidence', icon: CERTAINTY_ICON.verified },
              ]}
              onChange={setCertainty}
            />
          </Field>
        </div>
        <Field label="Description" error={fieldError(act.error, 'label')}>
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} required autoFocus />
        </Field>
        {isQualitative ? null : (
          <div className="form-row">
            {isHours ? (
              <Field label="Hours" error={fieldError(act.error, 'hoursHundredths')}>
                <input className="input" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />
              </Field>
            ) : (
              <>
                <Field label="Amount" error={fieldError(act.error, 'amountMinor')}>
                  <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                </Field>
                <Field label="Currency" error={fieldError(act.error, 'currency')}>
                  <input className="input" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value)} />
                </Field>
              </>
            )}
            <Field label="How often">
              <Select value={cadence} options={enumOptions(Object.keys(CADENCE_LABEL) as Cadence[], CADENCE_LABEL, CADENCE_ICON)} onChange={setCadence} />
            </Field>
          </div>
        )}
        <div className="form-row">
          <Field label="Period" error={fieldError(act.error, 'periodStart') ?? fieldError(act.error, 'periodEnd')}>
            <DateRangePicker
              openEnded
              start={periodStart}
              end={periodEnd}
              onChange={(range) => {
                setPeriodStart(range.start);
                setPeriodEnd(range.end);
              }}
            />
          </Field>
          {cadence === 'one_time' || isQualitative ? null : (
            <Field label="Yearly increase, %" error={fieldError(act.error, 'escalationBps')}>
              <input className="input" inputMode="decimal" value={escalation} onChange={(e) => setEscalation(e.target.value)} />
            </Field>
          )}
        </div>
        <Field label="Assumptions" hint="What has to be true for this figure to hold.">
          <textarea className="textarea" value={assumptions} onChange={(e) => setAssumptions(e.target.value)} />
        </Field>
        <Field label="Source">
          <input className="input" value={source} onChange={(e) => setSource(e.target.value)} />
        </Field>
        <Field label="Evidence" hint="Required for a verified figure: what shows it actually happened." error={fieldError(act.error, 'evidence')}>
          <textarea className="textarea" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
        </Field>
        {localError ? (
          <div className="note note-error" role="alert">
            {localError}
          </div>
        ) : null}
        <ErrorNote error={act.error} fields={['label', 'amountMinor', 'hoursHundredths', 'currency', 'periodStart', 'periodEnd', 'escalationBps', 'evidence']} />
        <div className="form-actions">
          <button className="button" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={act.busy}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function ValuePanel({ projectId }: { projectId: Id }) {
  const act = useAct();
  const year = todayIso().slice(0, 4);
  const [start, setStart] = useState(`${year}-01-01`);
  const [end, setEnd] = useState(`${year}-12-31`);
  const [dialog, setDialog] = useState<{ entry?: ValueEntry } | null>(null);
  const valid = Boolean(start && end && start <= end);
  const entries = useLoad(['value-entries', projectId], (c) => c.listValueEntries(projectId));
  const summary = useLoad(['value-summary', projectId, start, end], (c) => c.getValueSummary({ projectId, start, end }), { enabled: valid });

  if (entries.isPending) return <Loading what="figures" />;

  return (
    <div className="stack">
      <ErrorNote error={entries.error ?? summary.error ?? act.error} />
      <Section
        title="Totals for the period"
        note="Projected and verified amounts are never added together. A vendor quote is a comparison, not a saving. Recurring figures count once for each whole month or year inside the period."
        actions={
          <div className="inline-form">
            <DateRangePicker
              aria-label="Period"
              start={start}
              end={end}
              onChange={(range) => {
                setStart(range.start);
                setEnd(range.end);
              }}
            />
          </div>
        }
      >
        {!valid ? <div className="note note-error">The period must start on or before the day it ends.</div> : summary.data ? <ValueFigures summary={summary.data} /> : <Loading what="totals" />}
      </Section>

      <Section
        title={`Figures (${entries.data?.length ?? 0})`}
        flush
        actions={
          <button className="button button-small" type="button" onClick={() => setDialog({})}>
            Add a figure
          </button>
        }
      >
        {entries.data?.length === 0 ? <div className="empty">No figures yet. Add what the project costs, what it saves, and what buying instead would cost.</div> : null}
        {(entries.data ?? []).length > 0 ? (
          <table className="table">
            <thead>
              <tr>
                <th>Figure</th>
                <th>Kind</th>
                <th className="num">Amount</th>
                <th className="optional">Period</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(entries.data ?? []).map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <div className="row-title wrap">{entry.label}</div>
                    <div className="row-sub wrap">{entry.certainty === 'verified' ? `Evidence: ${entry.evidence}` : entry.assumptions ? `Assumes: ${entry.assumptions}` : 'No assumptions written'}</div>
                  </td>
                  <td>
                    {VALUE_CATEGORY_LABEL[entry.category]} <span className={entry.certainty === 'verified' ? 'badge badge-ok' : 'badge badge-plain'}>{entry.certainty === 'verified' ? 'Verified' : 'Projected'}</span>
                  </td>
                  <td className="num">
                    {entryAmount(entry)}
                    {entry.cadence !== 'one_time' && entry.category !== 'operational_improvement' ? <div className="row-sub">{CADENCE_LABEL[entry.cadence].toLowerCase()}</div> : null}
                  </td>
                  <td className="optional muted">
                    {entry.periodStart ? formatDate(entry.periodStart) : 'No start'}
                    {entry.periodEnd ? ` to ${formatDate(entry.periodEnd)}` : entry.cadence === 'one_time' ? '' : ', ongoing'}
                  </td>
                  <td className="num">
                    <button className="button button-quiet button-small" type="button" onClick={() => setDialog({ entry })}>
                      Edit
                    </button>
                    <button className="button button-quiet button-small" type="button" aria-label={`Delete ${entry.label}`} onClick={() => void act.run((c) => c.deleteValueEntry(entry.id))}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Section>
      <p className="faint"><CountOf count={entries.data?.length ?? 0} one="figure" /> recorded for this project.</p>
      {dialog ? <EntryDialog projectId={projectId} {...dialog} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
