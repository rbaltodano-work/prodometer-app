// The Report card on a project's Overview: what the progress report would say for a chosen
// period, on the page. Progress as it stands now (the ring, with how it was produced and the
// controls that set it), the report's three totals, the tasks and milestones completed and
// the other work done. "Make a report" opens the dialog on the same period for the PDF.
//
// It reads the same `progressReport` the PDF is made from, so it adds no rule: only the
// person's own actions count, and a task reopened since is marked, not dropped.

import { useState } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href } from '../../app/router';
import { dateIn, reportSpan, useTimeZone } from '../../app/timeZone';
import { PROGRESS_METHODS, type ProjectDetail, type ReportProject } from '../../domain/types';
import { ErrorNote, Section } from '../../ui/components';
import { projectColorVar } from '../../ui/FolderColorPicker';
import { PROGRESS_METHOD_LABEL, formatDate } from '../../ui/format';
import { PROGRESS_METHOD_ICON, REPORT_ICON, enumOptions } from '../../ui/icons';
import { ProgressRing } from '../../ui/ProgressRing';
import { Segmented } from '../../ui/Segmented';
import { Select } from '../../ui/Select';
import { Ticker } from '../../ui/Ticker';
import { RANGE_PRESET_LABEL, presetRange } from '../reports/presets';
import { OTHER_WORK_LABEL, rangeLabel } from '../reports/reportDocument';
import { ReportDialog } from '../reports/ReportDialog';

const PERIODS = ['this_week', 'last_week', 'this_month'] as const;
type Period = (typeof PERIODS)[number];

/** How many completed tasks the card lists; the rest are counted and are in the PDF. */
export const LISTED_TASKS = 5;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Every task the report counts for the project, newest first, whichever repository it is in. */
function completedTasks(project: ReportProject | undefined) {
  if (!project) return [];
  return project.repositories
    .flatMap((repository) => repository.tasks.map((task) => ({ ...task, repository: repository.name })))
    .sort((a, b) => b.completedAt - a.completedAt);
}

export function ProjectReport({ detail }: { detail: ProjectDetail }) {
  const { project } = detail;
  const [zone] = useTimeZone();
  const [period, setPeriod] = useState<Period>('this_week');
  const [reporting, setReporting] = useState(false);
  const today = dateIn(Date.now(), zone);
  const range = presetRange(period, today);

  const report = useLoad(
    ['progressReport', project.id, range.start, range.end, zone],
    (c) => {
      const { from, to } = reportSpan(range.start, range.end, zone, Date.now());
      return c.progressReport({ start: range.start, end: range.end, from, to, projectId: project.id });
    },
    { keepPrevious: true },
  );

  const data = report.data;
  const mine = data?.projects.find((p) => p.id === project.id);
  const tasks = completedTasks(mine);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' });
  const when = RANGE_PRESET_LABEL[period].toLowerCase();

  return (
    <Section
      title="Report"
      actions={
        <>
          <Segmented<Period> label="Period" value={period} options={PERIODS.map((p) => ({ value: p, label: RANGE_PRESET_LABEL[p] }))} onChange={setPeriod} />
          <button className="button" type="button" onClick={() => setReporting(true)}>
            <REPORT_ICON className="button-icon" aria-hidden="true" />
            Make a report
          </button>
        </>
      }>
      <p className="report-range">{rangeLabel(range.start, range.end)}</p>

      <div className="progress-summary">
        <ProgressNow detail={detail} />
        <div className="report-side">
          <div className="report-figures" aria-busy={report.isFetching}>
            <Figure value={data?.tasksCompleted} label={plural(data?.tasksCompleted ?? 0, 'Task completed', 'Tasks completed')} />
            <Figure value={data?.milestonesCompleted} label={plural(data?.milestonesCompleted ?? 0, 'Milestone completed', 'Milestones completed')} />
            <Figure value={data?.repositoriesWithWork} label={plural(data?.repositoriesWithWork ?? 0, 'Repository with work', 'Repositories with work')} />
          </div>
          <ProgressControls detail={detail} />
        </div>
      </div>

      <ErrorNote error={report.error} />

      {data ? (
        <div className="report-lists">
          <div className="report-block">
            <h3 className="report-heading">Completed {when}</h3>
            {tasks.length === 0 ? (
              <p className="faint">No tasks completed {when}.</p>
            ) : (
              <ul className="plain-list report-tasks">
                {tasks.slice(0, LISTED_TASKS).map((task) => (
                  <li key={task.id}>
                    <span className="task-id">{task.displayId}</span>
                    <a className="report-task-title" href={href(`/projects/${project.id}/tasks`, { task: task.id })}>
                      {task.title}
                    </a>
                    {task.reopened ? <span className="badge badge-attention">Reopened since</span> : null}
                    <span className="report-date">{day.format(new Date(task.completedAt))}</span>
                  </li>
                ))}
              </ul>
            )}
            {tasks.length > LISTED_TASKS ? (
              <p className="faint report-more">
                and {tasks.length - LISTED_TASKS} more in the report
              </p>
            ) : null}
          </div>

          {mine && mine.milestones.length > 0 ? (
            <div className="report-block">
              <h3 className="report-heading">Milestones completed</h3>
              <ul className="plain-list report-tasks">
                {mine.milestones.map((milestone) => (
                  <li key={milestone.id}>
                    <span className="report-task-title">{milestone.title}</span>
                    {milestone.reopened ? <span className="badge badge-attention">Reopened since</span> : null}
                    <span className="report-date">{day.format(new Date(milestone.completedAt))}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {mine && mine.otherWork.length > 0 ? (
            <div className="report-block">
              <h3 className="report-heading">Other work</h3>
              <ul className="report-counts">
                {mine.otherWork.map(({ kind, count }) => (
                  <li key={kind} className="badge">
                    {OTHER_WORK_LABEL[kind]} <strong>{count}</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {reporting ? <ReportDialog project={project} initialPreset={period} onClose={() => setReporting(false)} /> : null}
    </Section>
  );
}

function Figure({ value, label }: { value: number | undefined; label: string }) {
  return (
    <div className="figure">
      <div className="figure-value">{value === undefined ? '—' : <Ticker value={value} />}</div>
      <div className="figure-label">{label}</div>
    </div>
  );
}

/**
 * Progress as it stands now, as the report puts it. By milestones, with up to six, the ring
 * is one arc per milestone with the number done in the middle; otherwise it is the percentage.
 */
function ProgressNow({ detail }: { detail: ProjectDetail }) {
  const { project, progress, milestones } = detail;
  const byMilestones = project.progressMethod === 'milestones' && milestones.length > 0;
  const done = milestones.filter((m) => m.completedAt !== null).length;
  const label = progress.percent === null ? progress.basis : `${progress.percent}%: ${progress.basis}`;

  return (
    <ProgressRing
      percent={progress.percent}
      segments={byMilestones ? milestones.map((m) => ({ filled: m.completedAt !== null, weight: m.weight })) : undefined}
      label={`Progress now, ${label}`}
      color={projectColorVar(project.color)}
      title="Progress as it stands now, not for the period. A percentage is only shown together with how it was produced; Prodometer never infers progress from commits or activity.">
      {byMilestones ? (
        <>
          <Ticker className="progress-ring-figure" value={done} />
          <span className="progress-ring-of">of {milestones.length}</span>
        </>
      ) : (
        <span className="progress-ring-figure">{progress.percent === null ? '—' : <Ticker value={progress.percent} format={(n) => `${n}%`} />}</span>
      )}
    </ProgressRing>
  );
}

/** How the figure was produced, and the controls that set it. */
function ProgressControls({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  const { project, progress, milestones } = detail;
  const [percent, setPercent] = useState(project.manualProgressPct?.toString() ?? '');
  const byMilestones = project.progressMethod === 'milestones' && milestones.length > 0;
  const next = milestones.find((m) => m.completedAt === null);

  return (
    <div className="progress-detail">
      <p className="progress-basis">
        {byMilestones && progress.percent !== null ? `${progress.percent}% · ` : ''}
        {progress.basis}
        {byMilestones && next ? ` · Next: ${next.title}${next.targetDate ? `, ${formatDate(next.targetDate)}` : ''}` : ''}
      </p>
      <div className="inline-form">
        <Select
          className="progress-method"
          aria-label="How progress is worked out"
          title="How progress is worked out"
          value={project.progressMethod}
          options={enumOptions(PROGRESS_METHODS, PROGRESS_METHOD_LABEL, PROGRESS_METHOD_ICON)}
          onChange={(progressMethod) => void act.run((c) => c.updateProject(project.id, { progressMethod }))}
        />
        {project.progressMethod === 'manual' ? (
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              void act.run((c) => c.updateProject(project.id, { manualProgressPct: percent.trim() === '' ? null : Number(percent) }));
            }}
          >
            <input className="input progress-set-input" type="number" min={0} max={100} step={1} aria-label="Progress, percent" placeholder="0 to 100" value={percent} onChange={(e) => setPercent(e.target.value)} />
            <button className="button" type="submit">
              Set
            </button>
          </form>
        ) : null}
      </div>
      <ErrorNote error={act.error} />
    </div>
  );
}
