// Pure helpers for drawing a Git diff: pairing lines for the side-by-side layout, finding
// search matches, and which line number a comment points at.

import type { RepositoryDiffLine } from '../domain/types';

export interface SplitRow {
  /** The line before the change (removed or unchanged), or null for an empty cell. */
  left: RepositoryDiffLine | null;
  /** The line after the change (added or unchanged), or null for an empty cell. */
  right: RepositoryDiffLine | null;
}

/**
 * Lines of one hunk as side-by-side rows: an unchanged line on both sides, and each run of
 * removed lines next to the run of added lines that follows it.
 */
export function splitRows(lines: RepositoryDiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let removed: RepositoryDiffLine[] = [];
  let added: RepositoryDiffLine[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      rows.push({ left: removed[i] ?? null, right: added[i] ?? null });
    }
    removed = [];
    added = [];
  };
  for (const line of lines) {
    if (line.kind === 'removed') {
      if (added.length > 0) flush();
      removed.push(line);
    } else if (line.kind === 'added') {
      added.push(line);
    } else {
      flush();
      rows.push({ left: line, right: line });
    }
  }
  flush();
  return rows;
}

export interface TextPart {
  text: string;
  match: boolean;
}

/** `text` cut where `query` occurs, case ignored. No query, no matches. */
export function highlight(text: string, query: string): TextPart[] {
  const needle = query.toLowerCase();
  if (needle === '') return [{ text, match: false }];
  const haystack = text.toLowerCase();
  const parts: TextPart[] = [];
  let from = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, from)) {
    if (at > from) parts.push({ text: text.slice(from, at), match: false });
    parts.push({ text: text.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts.length > 0 ? parts : [{ text, match: false }];
}

/** Whether any line of the hunks contains `query`, case ignored. */
export function hasMatch(hunks: Array<{ lines: RepositoryDiffLine[] }>, query: string): boolean {
  const needle = query.toLowerCase();
  if (needle === '') return false;
  return hunks.some((h) => h.lines.some((l) => l.text.toLowerCase().includes(needle)));
}

export type LineSide = 'old' | 'new';

/** The side and number a comment on this line points at: removed lines count before the change. */
export function lineTarget(line: RepositoryDiffLine): { side: LineSide; number: number } | null {
  if (line.kind === 'removed') return line.oldLine === null ? null : { side: 'old', number: line.oldLine };
  return line.newLine === null ? null : { side: 'new', number: line.newLine };
}

/** Whether `line` is the one numbered `number` on `side`. */
export function isLine(line: RepositoryDiffLine, side: LineSide, number: number): boolean {
  return side === 'old' ? line.kind !== 'added' && line.oldLine === number : line.kind !== 'removed' && line.newLine === number;
}

/** "line 4" or "lines 4–9". */
export function linesLabel(start: number, end: number): string {
  return start === end ? `line ${start}` : `lines ${start}–${end}`;
}
