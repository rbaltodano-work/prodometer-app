// Line-by-line difference between two texts, for reviewing a proposed change.
// A longest-common-subsequence table is plenty for documents the size of a context
// record or an AGENTS.md file.

export interface DiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
}

function lines(text: string): string[] {
  if (text === '') return [];
  return text.replace(/\r\n/g, '\n').split('\n');
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = lines(before);
  const b = lines(after);
  const width = b.length + 1;
  // table[i * width + j] = length of the common subsequence of a[i..] and b[j..]
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? (table[(i + 1) * width + j + 1] ?? 0) + 1 : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      result.push({ kind: 'same', text: a[i] ?? '' });
      i++;
      j++;
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) {
      result.push({ kind: 'remove', text: a[i++] ?? '' });
    } else {
      result.push({ kind: 'add', text: b[j++] ?? '' });
    }
  }
  while (i < a.length) result.push({ kind: 'remove', text: a[i++] ?? '' });
  while (j < b.length) result.push({ kind: 'add', text: b[j++] ?? '' });
  return result;
}

export function diffSummary(diff: DiffLine[]): string {
  const added = diff.filter((line) => line.kind === 'add').length;
  const removed = diff.filter((line) => line.kind === 'remove').length;
  if (added === 0 && removed === 0) return 'No change';
  const parts = [];
  if (added > 0) parts.push(`${added} ${added === 1 ? 'line' : 'lines'} added`);
  if (removed > 0) parts.push(`${removed} ${removed === 1 ? 'line' : 'lines'} removed`);
  return parts.join(', ');
}
