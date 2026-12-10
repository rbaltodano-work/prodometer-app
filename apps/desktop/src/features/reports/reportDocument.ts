// What a progress report says, block by block, before it is laid out on pages. Kept apart
// from the PDF drawing so the wording can be tested as text.
//
// The report shows the date range only, never the times it was cut at. Dates of single
// items ("Dec 4") are read in the report's time zone.

import type { IsoDate, OtherWorkKind, ProgressReport, ReportProject, TaskLink } from '../../domain/types';

export type Block =
  | { kind: 'header'; title: string; range: string; scope: string }
  | { kind: 'stats'; items: Array<{ value: number; label: string }> }
  | { kind: 'project'; name: string; key: string; archived: boolean }
  | { kind: 'progress'; percent: number | null; basis: string }
  | { kind: 'heading'; text: string }
  | { kind: 'repository'; name: string; url: string | null; unattached: boolean }
  | { kind: 'milestone'; title: string; date: string; reopened: boolean }
  | { kind: 'task'; id: string; title: string; date: string; reopened: boolean }
  | { kind: 'link'; label: string; code: string | null; text: string }
  | { kind: 'note'; text: string }
  | { kind: 'count'; label: string; value: number };

export const OTHER_WORK_LABEL: Record<OtherWorkKind, string> = {
  tasks_created: 'Tasks created',
  context_edited: 'Context records and documents edited',
  proposals_decided: 'Agent proposals approved or rejected',
  requests_recorded: 'Requests and conversations recorded',
};

const longDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
const longMonthDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' });

function utc(date: IsoDate): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

/** "December 1 – December 7, 2026", "December 28, 2026 – January 3, 2027" or "December 10, 2026". */
export function rangeLabel(start: IsoDate, end: IsoDate): string {
  if (start === end) return longDate.format(utc(start));
  if (start.slice(0, 4) === end.slice(0, 4)) return `${longMonthDay.format(utc(start))} – ${longDate.format(utc(end))}`;
  return `${longDate.format(utc(start))} – ${longDate.format(utc(end))}`;
}

function linkBlock(link: TaskLink): Block {
  if (link.kind === 'commit') return { kind: 'link', label: 'Commit', code: (link.commitSha ?? '').slice(0, 7), text: link.title };
  const url = link.url ?? '';
  return { kind: 'link', label: 'Pull request', code: null, text: link.title ? `${link.title} · ${url}` : url };
}

function projectBlocks(project: ReportProject, day: (t: number) => string): Block[] {
  const blocks: Block[] = [
    { kind: 'project', name: project.name, key: project.key, archived: project.status === 'archived' },
    { kind: 'progress', percent: project.progress.percent, basis: project.progress.basis },
  ];

  if (project.milestones.length > 0) {
    blocks.push({ kind: 'heading', text: 'Milestones completed' });
    for (const m of project.milestones) blocks.push({ kind: 'milestone', title: m.title, date: day(m.completedAt), reopened: m.reopened });
  }

  if (project.repositories.length > 0) {
    blocks.push({ kind: 'heading', text: 'Tasks completed, by repository' });
    for (const repository of project.repositories) {
      blocks.push({ kind: 'repository', name: repository.name ?? 'Not tied to a repository', url: repository.remoteUrl, unattached: repository.id === null });
      if (repository.tasks.length === 0) {
        blocks.push({ kind: 'note', text: 'No tasks completed in this range.' });
        continue;
      }
      for (const task of repository.tasks) {
        blocks.push({ kind: 'task', id: task.displayId, title: task.title, date: day(task.completedAt), reopened: task.reopened });
        for (const link of task.links) blocks.push(linkBlock(link));
      }
    }
  }

  if (project.otherWork.length > 0) {
    blocks.push({ kind: 'heading', text: 'Other work' });
    for (const { kind, count } of project.otherWork) blocks.push({ kind: 'count', label: OTHER_WORK_LABEL[kind], value: count });
  }
  return blocks;
}

/** The report as blocks: the header, the totals, then each project. */
export function reportBlocks(report: ProgressReport, options: { timeZone: string; scope: string }): Block[] {
  const short = new Intl.DateTimeFormat('en-US', { timeZone: options.timeZone, month: 'short', day: 'numeric' });
  const day = (t: number) => short.format(new Date(t));
  const range = rangeLabel(report.start, report.end);
  const blocks: Block[] = [
    { kind: 'header', title: 'Progress report', range, scope: options.scope },
    {
      kind: 'stats',
      items: [
        { value: report.tasksCompleted, label: report.tasksCompleted === 1 ? 'Task completed' : 'Tasks completed' },
        { value: report.milestonesCompleted, label: report.milestonesCompleted === 1 ? 'Milestone completed' : 'Milestones completed' },
        { value: report.repositoriesWithWork, label: report.repositoriesWithWork === 1 ? 'Repository with completed work' : 'Repositories with completed work' },
      ],
    },
  ];
  if (report.projects.length === 0) {
    blocks.push({ kind: 'note', text: `Nothing recorded for ${range}.` });
    return blocks;
  }
  for (const project of report.projects) blocks.push(...projectBlocks(project, day));
  return blocks;
}

/** A block's words on one line, for tests and for reading a report as text. */
export function blockText(block: Block): string {
  switch (block.kind) {
    case 'header':
      return `${block.title} | ${block.range} | ${block.scope}`;
    case 'stats':
      return block.items.map((i) => `${i.value} ${i.label}`).join(' | ');
    case 'project':
      return `${block.name} ${block.key}${block.archived ? ' Archived' : ''}`;
    case 'progress':
      return block.percent === null ? `Not measured · ${block.basis}` : `${block.percent}% · ${block.basis}`;
    case 'heading':
      return block.text;
    case 'repository':
      return block.url ? `${block.name} ${block.url}` : block.name;
    case 'milestone':
      return `${block.title} ${block.date}${block.reopened ? ' Reopened since' : ''}`;
    case 'task':
      return `${block.id} ${block.title} ${block.date}${block.reopened ? ' Reopened since' : ''}`;
    case 'link':
      return [block.label, block.code, block.text].filter(Boolean).join(' ');
    case 'note':
      return block.text;
    case 'count':
      return `${block.label} ${block.value}`;
  }
}

/** "ATLAS progress report 2026-12-01 to 2026-12-07.pdf", or without a key for every project. */
export function reportFileName(report: Pick<ProgressReport, 'start' | 'end'>, projectKey: string | null): string {
  const range = report.start === report.end ? report.start : `${report.start} to ${report.end}`;
  return `${projectKey ? `${projectKey} progress report` : 'Progress report'} ${range}.pdf`;
}
