import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { ProgressReport } from '../../domain/types';
import { matchPreset, presetRange } from './presets';
import { blockText, rangeLabel, reportBlocks, reportFileName, type Block } from './reportDocument';
import { drawable, renderReportPdf, wrap } from './reportPdf';

const NY = 'America/New_York';

function sampleReport(overrides: Partial<ProgressReport> = {}): ProgressReport {
  return {
    start: '2026-12-01',
    end: '2026-12-07',
    from: Date.UTC(2026, 11, 1, 5),
    to: Date.UTC(2026, 11, 8, 5) - 1,
    generatedAt: Date.UTC(2026, 11, 10, 17),
    tasksCompleted: 2,
    milestonesCompleted: 1,
    repositoriesWithWork: 1,
    projects: [
      {
        id: 'p1',
        key: 'ATLAS',
        name: 'Parcel Atlas',
        status: 'archived',
        progress: { percent: 40, method: 'milestones', basis: '2 of 5 milestones complete' },
        milestones: [{ id: 'm1', title: 'Pilot', completedAt: Date.UTC(2026, 11, 3, 15), reopened: false }],
        repositories: [
          {
            id: 'r1',
            name: 'atlas-web',
            remoteUrl: 'https://example.com/atlas/atlas-web.git',
            tasks: [
              {
                id: 't1',
                displayId: 'ATLAS-3',
                title: 'Badge reader screen',
                priority: 'high',
                // 11 PM on December 4 in New York, already December 5 in UTC.
                completedAt: Date.UTC(2026, 11, 5, 4),
                reopened: false,
                links: [
                  { id: 'l1', taskId: 't1', kind: 'commit', commitSha: 'abc1234def', url: null, title: 'Add the screen', addedBy: 'human', createdAt: 0 },
                  { id: 'l2', taskId: 't1', kind: 'pull_request', commitSha: null, url: 'https://example.com/atlas/atlas-web/pull/7', title: '', addedBy: 'agent', createdAt: 0 },
                ],
              },
            ],
          },
          { id: 'r2', name: 'atlas-api', remoteUrl: null, tasks: [] },
          { id: null, name: null, remoteUrl: null, tasks: [{ id: 't2', displayId: 'ATLAS-4', title: 'Fix the export', priority: 'medium', completedAt: Date.UTC(2026, 11, 6, 15), reopened: true, links: [] }] },
        ],
        otherWork: [{ kind: 'tasks_created', count: 4 }],
      },
    ],
    ...overrides,
  };
}

describe('range presets', () => {
  // 2026-12-10 is a Thursday.
  it('start weeks on Sunday and months on the 1st, and end no later than today', () => {
    expect(presetRange('this_week', '2026-12-10')).toEqual({ start: '2026-12-06', end: '2026-12-10' });
    expect(presetRange('last_week', '2026-12-10')).toEqual({ start: '2026-11-29', end: '2026-12-05' });
    expect(presetRange('this_month', '2026-12-10')).toEqual({ start: '2026-12-01', end: '2026-12-10' });
    expect(presetRange('last_month', '2026-12-10')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(presetRange('last_month', '2026-01-15')).toEqual({ start: '2025-12-01', end: '2025-12-31' });
    expect(presetRange('this_week', '2026-12-06')).toEqual({ start: '2026-12-06', end: '2026-12-06' });
  });

  it('give today alone, and all time from the day the workspace was created', () => {
    expect(presetRange('today', '2026-12-10')).toEqual({ start: '2026-12-10', end: '2026-12-10' });
    expect(presetRange('all_time', '2026-12-10', '2026-03-14')).toEqual({ start: '2026-03-14', end: '2026-12-10' });
    expect(presetRange('all_time', '2026-12-10')).toEqual({ start: '2026-12-10', end: '2026-12-10' });
    expect(presetRange('all_time', '2026-12-10', '2027-01-01')).toEqual({ start: '2026-12-10', end: '2026-12-10' });
  });
});

describe('matching picked dates to a range', () => {
  // 2026-12-10 is a Thursday; the workspace was created on 2026-03-14.
  const match = (start: string, end: string) => matchPreset({ start, end }, '2026-12-10', '2026-03-14');

  it('names the range the days make up', () => {
    expect(match('2026-12-10', '2026-12-10')).toBe('today');
    expect(match('2026-12-06', '2026-12-10')).toBe('this_week');
    expect(match('2026-11-29', '2026-12-05')).toBe('last_week');
    expect(match('2026-12-01', '2026-12-10')).toBe('this_month');
    expect(match('2026-11-01', '2026-11-30')).toBe('last_month');
    expect(match('2026-03-14', '2026-12-10')).toBe('all_time');
  });

  it('falls back to dates chosen', () => {
    expect(match('2026-12-09', '2026-12-09')).toBe('custom');
    expect(match('2026-12-06', '2026-12-09')).toBe('custom');
    expect(match('2026-11-01', '2026-11-29')).toBe('custom');
    expect(match('2026-12-01', '2026-12-31')).toBe('custom');
  });

  it('prefers the earlier name when two agree', () => {
    // On a Sunday, today alone is also this week.
    expect(matchPreset({ start: '2026-12-06', end: '2026-12-06' }, '2026-12-06')).toBe('today');
    // On the 1st, today alone is also this month.
    expect(matchPreset({ start: '2026-12-01', end: '2026-12-01' }, '2026-12-01')).toBe('today');
  });
});

describe('report wording', () => {
  it('gives the range as dates only', () => {
    expect(rangeLabel('2026-12-01', '2026-12-07')).toBe('December 1 – December 7, 2026');
    expect(rangeLabel('2026-12-28', '2027-01-03')).toBe('December 28, 2026 – January 3, 2027');
    expect(rangeLabel('2026-12-10', '2026-12-10')).toBe('December 10, 2026');
  });

  it('lists projects, milestones, tasks by repository and their links', () => {
    const blocks = reportBlocks(sampleReport(), { timeZone: NY, scope: 'Parcel Atlas (ATLAS)' });
    const text = blocks.map(blockText);
    expect(text.slice(0, 2)).toEqual([
      'Progress report | December 1 – December 7, 2026 | Parcel Atlas (ATLAS)',
      '2 Tasks completed | 1 Milestone completed | 1 Repository with completed work',
    ]);
    expect(text).toEqual(
      expect.arrayContaining([
        'Parcel Atlas ATLAS Archived',
        '40% · 2 of 5 milestones complete',
        'Milestones completed',
        'Pilot Dec 3',
        'Tasks completed, by repository',
        'atlas-web https://example.com/atlas/atlas-web.git',
        'ATLAS-3 Badge reader screen Dec 4',
        'Commit abc1234 Add the screen',
        'Pull request https://example.com/atlas/atlas-web/pull/7',
        'atlas-api',
        'No tasks completed in this range.',
        'Not tied to a repository',
        'ATLAS-4 Fix the export Dec 6 Reopened since',
        'Other work',
        'Tasks created 4',
      ]),
    );
    expect(text.join('\n')).not.toMatch(/\d{1,2}:\d{2}/);
    expect(blocks.find((b) => b.kind === 'repository' && b.name === 'Not tied to a repository')).toMatchObject({ unattached: true });
  });

  it('says so when there is nothing to report', () => {
    const text = reportBlocks(sampleReport({ projects: [], tasksCompleted: 0, milestonesCompleted: 0, repositoriesWithWork: 0 }), { timeZone: NY, scope: 'All projects' }).map(blockText);
    expect(text).toContain('Nothing recorded for December 1 – December 7, 2026.');
    expect(text).toContain('0 Tasks completed | 0 Milestones completed | 0 Repositories with completed work');
  });

  it('names the file after the project and the dates', () => {
    expect(reportFileName({ start: '2026-12-01', end: '2026-12-07' }, 'ATLAS')).toBe('ATLAS progress report 2026-12-01 to 2026-12-07.pdf');
    expect(reportFileName({ start: '2026-12-10', end: '2026-12-10' }, null)).toBe('Progress report 2026-12-10.pdf');
  });
});

describe('the PDF', () => {
  const monospace = { widthOfTextAtSize: (text: string, size: number) => text.length * size * 0.5 };

  it('wraps long lines and splits words longer than a line', () => {
    expect(wrap('one two three four five', monospace, 10, 50)).toEqual(['one two', 'three four', 'five']);
    expect(wrap('abcdefghijklmnop', monospace, 10, 50)).toEqual(['abcdefghij', 'klmnop']);
    expect(wrap('', monospace, 10, 50)).toEqual(['']);
  });

  it('replaces characters Helvetica cannot draw', () => {
    expect(drawable('Café – “done” → 完了\nnext')).toBe('Café – “done” ? ?? next');
    expect(drawable('UTC−05:00')).toBe('UTC-05:00');
  });

  it('is a PDF with a page for every screenful of lines', async () => {
    const blocks = reportBlocks(sampleReport(), { timeZone: NY, scope: 'Parcel Atlas (ATLAS)' });
    const bytes = await renderReportPdf(blocks, 'Prodometer progress report · December 1 – December 7, 2026', 'Progress report');
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);

    const many: Block[] = [
      ...blocks,
      ...Array.from({ length: 150 }, (_, i): Block => ({ kind: 'task', id: `ATLAS-${i}`, title: `A task with a title that 完了 goes on for a while ${i}`, date: 'Dec 4', reopened: i % 7 === 0 })),
    ];
    const long = await PDFDocument.load(await renderReportPdf(many, 'footer', 'Progress report'));
    expect(long.getPageCount()).toBeGreaterThan(2);
    expect(long.getTitle()).toBe('Progress report');
  });
});
