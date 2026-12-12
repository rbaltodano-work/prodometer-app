// Make a progress report: choose a range (a ready-made one or two dates) and what it
// covers, and a PDF of what you did in that range is downloaded.
//
// The chosen dates become a span of time here, in the time zone from Settings, because
// the core has no time zone of its own; the core decides what counts.

import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { dateIn, reportSpan, timeZoneLabel, useTimeZone } from '../../app/timeZone';
import type { Id } from '../../domain/types';
import { DateRangePicker } from '../../ui/DatePicker';
import { Dialog, ErrorNote, Field, fieldError } from '../../ui/components';
import { downloadFile } from '../../ui/download';
import { Select } from '../../ui/Select';
import { RANGE_PRESETS, RANGE_PRESET_LABEL, matchPreset, presetRange, type RangePreset } from './presets';
import { rangeLabel, reportBlocks, reportFileName } from './reportDocument';
import { renderReportPdf } from './reportPdf';

type Scope = 'project' | 'all';

export function ReportDialog({ project, initialPreset = 'this_week', onClose }: {
  project: { id: Id; name: string; key: string };
  /** The range the dialog opens on, such as the period the Report card shows. */
  initialPreset?: Exclude<RangePreset, 'custom'>;
  onClose: () => void;
}) {
  const act = useAct();
  const [zone] = useTimeZone();
  const today = dateIn(Date.now(), zone);
  const workspaces = useLoad(['workspaces'], (c) => c.listWorkspaces());
  const active = workspaces.data?.workspaces.find((w) => w.id === workspaces.data?.activeId);
  const firstDay = active ? dateIn(active.createdAt, zone) : today;
  const [preset, setPreset] = useState<RangePreset>(initialPreset);
  const [custom, setCustom] = useState(() => presetRange(initialPreset, today));
  // A ready-made range is worked out on every render, so All time fills in once the
  // workspace has loaded and Today stays today.
  const range = preset === 'custom' ? custom : presetRange(preset, today, firstDay);
  const [scope, setScope] = useState<Scope>('project');
  const [done, setDone] = useState<string | null>(null);

  function choosePreset(next: RangePreset) {
    if (next === 'custom') setCustom(range);
    setPreset(next);
  }

  /** Dates picked in the calendar select the range they make up, if it has a name. */
  function chooseDates(next: { start: string; end: string }) {
    setPreset(matchPreset(next, today, firstDay));
    setCustom(next);
  }


  function submit(event: FormEvent) {
    event.preventDefault();
    setDone(null);
    const projectId = scope === 'project' ? project.id : null;
    const { from, to } = range.start && range.end ? reportSpan(range.start, range.end, zone, Date.now()) : { from: 0, to: 0 };
    void act.run(
      async (c) => {
        const report = await c.progressReport({ start: range.start, end: range.end, from, to, projectId });
        const blocks = reportBlocks(report, { timeZone: zone, scope: projectId ? `${project.name} (${project.key})` : 'All projects' });
        const label = rangeLabel(report.start, report.end);
        const bytes = await renderReportPdf(blocks, `Prodometer progress report · ${label}`, `Progress report, ${label}`);
        return { bytes, fileName: reportFileName(report, projectId ? project.key : null) };
      },
      ({ bytes, fileName }) => {
        downloadFile(bytes, fileName, 'application/pdf');
        setDone(fileName);
      },
    );
  }

  return (
    <Dialog title="Make a progress report" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p className="field-hint">
          A PDF of the tasks and milestones you completed, by project and repository, and the other work you did. Only your own actions count, not agents'.
        </p>
        <Field label="Range">
          <Select value={preset} options={RANGE_PRESETS.map((p) => ({ value: p, label: RANGE_PRESET_LABEL[p] }))} onChange={choosePreset} aria-label="Range" />
        </Field>
        <Field label="Days" error={fieldError(act.error, 'start') ?? fieldError(act.error, 'end')}>
          <DateRangePicker start={range.start} end={range.end} onChange={chooseDates} aria-label="Days" />
        </Field>
        <p className="field-hint">
          Each day runs from 12:00 AM to midnight, {timeZoneLabel(zone, Date.now())}; a range that ends today or later runs to now. Change the time zone in Settings.
        </p>
        <Field label="Covers">
          <Select<Scope>
            value={scope}
            options={[
              { value: 'project', label: `${project.name} only` },
              { value: 'all', label: 'All projects, archived ones included' },
            ]}
            onChange={setScope}
            aria-label="Covers"
          />
        </Field>
        <ErrorNote error={act.error} fields={['start', 'end']} />
        {done ? (
          <p className="field-hint" role="status">
            Downloaded {done}.
          </p>
        ) : null}
        <div className="form-actions">
          <button className="button" type="button" onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </button>
          <button className="button button-primary" type="submit" disabled={act.busy || !range.start || !range.end}>
            {act.busy ? 'Making the PDF…' : 'Download PDF'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
