// The Overview's Progress card brings together current progress, milestone controls,
// and tasks completed this week. The report dialog handles other date ranges and totals.

import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { href } from '../../app/router';
import { dateIn, reportSpan, useTimeZone } from '../../app/timeZone';
import { PROGRESS_METHODS, type ProjectDetail, type ReportProject } from '../../domain/types';
import { ErrorNote, Section } from '../../ui/components';
import { projectColorVar } from '../../ui/FolderColorPicker';
import { PROGRESS_METHOD_LABEL, formatDate } from '../../ui/format';
import { PROGRESS_METHOD_ICON, REPORT_ICON, enumOptions } from '../../ui/icons';
import { ProgressRing } from '../../ui/ProgressRing';
import { DatePicker } from '../../ui/DatePicker';
import { Select } from '../../ui/Select';
import { Ticker } from '../../ui/Ticker';
import { presetRange } from '../reports/presets';
import { ReportDialog } from '../reports/ReportDialog';

export const LISTED_TASKS = 5;

function completedTasks(project: ReportProject | undefined) {
  return project?.repositories.flatMap((repository) => repository.tasks)
    .sort((a, b) => b.completedAt - a.completedAt) ?? [];
}

export function ProjectReport({ detail }: { detail: ProjectDetail }) {
  const { project } = detail;
  const [zone] = useTimeZone();
  const [reporting, setReporting] = useState(false);
  const range = presetRange('this_week', dateIn(Date.now(), zone));
  const report = useLoad(
    ['progressReport', project.id, range.start, range.end, zone],
    (c) => {
      const { from, to } = reportSpan(range.start, range.end, zone, Date.now());
      return c.progressReport({ start: range.start, end: range.end, from, to, projectId: project.id });
    },
    { keepPrevious: true },
  );
  const tasks = completedTasks(report.data?.projects.find((p) => p.id === project.id));
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' });

  return (
    <Section title={<a className="overview-module-link" href={href(`/projects/${project.id}/metrics`)}>Progress</a>}>
      <div className="progress-module">
        <div className="progress-summary">
          <ProgressNow detail={detail} />
          <p className="progress-basis">{detail.progress.basis}</p>
          <ProgressControls detail={detail} />
        </div>

        <ProgressMilestones detail={detail} />

        <ErrorNote error={report.error} />
        {report.data ? (
          <section className="progress-group">
            <h3 className="progress-group-title">Completed this week</h3>
            {tasks.length === 0 ? (
              <p className="faint">No tasks completed this week.</p>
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
            {tasks.length > LISTED_TASKS ? <p className="faint report-more">and {tasks.length - LISTED_TASKS} more in the report</p> : null}
          </section>
        ) : null}

        <button className="button progress-report-button" type="button" onClick={() => setReporting(true)}>
          <REPORT_ICON className="button-icon" aria-hidden="true" />
          Make a report
        </button>
      </div>
      {reporting ? <ReportDialog project={project} onClose={() => setReporting(false)} /> : null}
    </Section>
  );
}

function ProgressMilestones({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  const [title, setTitle] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [weight, setWeight] = useState('1');

  function add(event: FormEvent) {
    event.preventDefault();
    void act.run((c) => c.addMilestone(detail.project.id, { title, targetDate: targetDate || null, weight: Number(weight) || 1 }), () => {
      setTitle('');
      setTargetDate('');
      setWeight('1');
    });
  }

  return (
    <section className="progress-group">
      <h3 className="progress-group-title">Milestones</h3>
      {detail.milestones.length === 0 ? <p className="faint">None defined.</p> : null}
      <ul className="plain-list overview-milestones">
        {detail.milestones.map((milestone) => (
          <li key={milestone.id}>
            <label className="check grow">
              <input type="checkbox" checked={milestone.completedAt !== null} onChange={(e) => void act.run((c) => c.setMilestoneCompleted(milestone.id, e.target.checked))} />
              <span className={milestone.completedAt !== null ? 'done-text' : undefined}>{milestone.title}</span>
            </label>
            <span className="faint">
              weight {milestone.weight}
              {milestone.targetDate ? ` · ${formatDate(milestone.targetDate)}` : ''}
            </span>
            <button className="button button-quiet button-small" type="button" aria-label={`Remove milestone ${milestone.title}`} onClick={() => void act.run((c) => c.removeMilestone(milestone.id))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form className="inline-form overview-milestone-form" onSubmit={add}>
        <input className="input" aria-label="New milestone" placeholder="Add a milestone" value={title} onChange={(e) => setTitle(e.target.value)} />
        <DatePicker aria-label="Target date" value={targetDate} onChange={setTargetDate} />
        <input className="input" type="number" min={1} max={100} aria-label="Weight" title="Weight: how much this milestone counts towards progress" value={weight} onChange={(e) => setWeight(e.target.value)} />
        <button className="button" type="submit" disabled={!title.trim()}>
          Add
        </button>
      </form>
      <ErrorNote error={act.error} />
    </section>
  );
}

/**
 * Progress as it stands now, as the report puts it. By milestones, with up to six, the ring
 * is one arc per milestone. The current percentage stays in the middle.
 */
function ProgressNow({ detail }: { detail: ProjectDetail }) {
  const { project, progress, milestones } = detail;
  const byMilestones = project.progressMethod === 'milestones' && milestones.length > 0;
  const label = progress.percent === null ? progress.basis : `${progress.percent}%: ${progress.basis}`;

  return (
    <ProgressRing
      percent={progress.percent}
      segments={byMilestones ? milestones.map((m) => ({ filled: m.completedAt !== null, weight: m.weight })) : undefined}
      label={`Progress now, ${label}`}
      color={projectColorVar(project.color)}
      title="Progress as it stands now, not for the period. A percentage is only shown together with how it was produced; Prodometer never infers progress from commits or activity.">
      <span className="progress-ring-figure">
        {progress.percent === null ? '—' : <Ticker value={progress.percent} format={(n) => `${n}%`} />}
      </span>
    </ProgressRing>
  );
}

/** How the figure was produced, and the controls that set it. */
function ProgressControls({ detail }: { detail: ProjectDetail }) {
  const act = useAct();
  const { project } = detail;
  const [percent, setPercent] = useState(project.manualProgressPct?.toString() ?? '');

  return (
    <div className="progress-detail">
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
