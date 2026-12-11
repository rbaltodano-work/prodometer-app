import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepositoryDiffFile } from '../domain/types';
import { DiffFiles, DiffToolbar, type DiffFilesProps } from './DiffView';

afterEach(cleanup);

const FILE: RepositoryDiffFile & { focusNote: string; outsideScope: boolean } = {
  path: 'src/area.ts', oldPath: null, change: 'modified', binary: false, insertions: 2, deletions: 1, truncated: false, focusNote: 'The rounding', outsideScope: true,
  hunks: [{ header: '@@ -1,3 +1,4 @@', lines: [
    { kind: 'context', text: 'export function area() {', oldLine: 1, newLine: 1 },
    { kind: 'removed', text: '  return w * h;', oldLine: 2, newLine: null },
    { kind: 'added', text: '  const a = w * h;', oldLine: null, newLine: 2 },
    { kind: 'added', text: '  return Math.round(a);', oldLine: null, newLine: 3 },
    { kind: 'context', text: '}', oldLine: 3, newLine: 4 },
  ] }],
};

function Harness(props: Partial<DiffFilesProps>) {
  const container = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [layout, setLayout] = useState<'unified' | 'split'>('unified');
  return (
    <div ref={container}>
      <DiffToolbar container={container} query={query} onQuery={setQuery} layout={layout} onLayout={setLayout} ignoreWhitespace={false} onIgnoreWhitespace={() => {}} />
      <DiffFiles files={[FILE]} layout={layout} query={query} {...props} />
    </div>
  );
}

describe('DiffFiles', () => {
  it('shows the review badges, and opens a file that matches the search with its matches marked', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    expect(screen.getByText('Look closely')).toBeTruthy();
    expect(screen.getByText('Outside scope')).toBeTruthy();
    expect(screen.queryByText('const a = w * h;', { exact: false })).toBeNull();

    await user.type(screen.getByLabelText('Find in the changes'), 'w * h');
    expect(container.querySelectorAll('mark[data-diff-match]')).toHaveLength(2);
    expect(await screen.findByText('1 of 2')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(screen.getByText('2 of 2')).toBeTruthy();
    expect(screen.getByText('The rounding')).toBeTruthy();
  });

  it('draws the old and new side by side', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    await user.click(screen.getByRole('radio', { name: 'Side by side' }));
    await user.click(screen.getByText('src/area.ts'));
    const first = container.querySelectorAll('tr.repo-diff-line')[1]!;
    expect(first.querySelectorAll('td')).toHaveLength(4);
    expect(first.textContent).toContain('return w * h;');
    expect(first.textContent).toContain('const a = w * h;');
  });

  it('picks lines for a comment, Shift extending the pick, and marks a file looked at', async () => {
    const user = userEvent.setup();
    const onComment = vi.fn(async () => true);
    const onViewed = vi.fn();
    render(<Harness onComment={onComment} onViewed={onViewed} commentsFor={() => [{ id: 'c1', side: 'old', lineStart: 2, lineEnd: 2, body: 'Why not round here?', author: 'You', createdAt: Date.now() }]} />);
    await user.click(screen.getByText('src/area.ts'));
    expect(screen.getByText('Why not round here?')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Comment on line 2 of src/area.ts' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: 'Comment on line 3 of src/area.ts' }));
    await user.keyboard('{/Shift}');
    const box = screen.getByLabelText(/Comment on lines 2–3/);
    await user.type(box, 'Round once');
    await user.click(screen.getByRole('button', { name: 'Comment' }));
    expect(onComment).toHaveBeenCalledWith({ path: 'src/area.ts', side: 'new', start: 2, end: 3 }, 'Round once');
    expect(screen.queryByLabelText(/Comment on lines/)).toBeNull();

    await user.click(within(screen.getByText('Looked at').closest('label')!).getByRole('checkbox'));
    expect(onViewed).toHaveBeenCalledWith(expect.objectContaining({ path: 'src/area.ts' }), true);
  });
});
