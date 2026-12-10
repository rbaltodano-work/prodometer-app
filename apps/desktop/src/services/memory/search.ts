// Text matching for the stand-in's search.
//
// This is how the browser preview finds things. It is not a rule ported from prodometer-core:
// the Rust core has no search yet, and the desktop build needs one there (SQLite's FTS5,
// or LIKE over the same columns) giving the same results for the same cases before it can
// supply ProdometerClient.search. The tests in memoryClient.test.ts describe those cases.
//
// A thing matches when every word of the query appears somewhere in its text, case
// ignored. Matches are scored so that an exact identifier comes first, then titles that
// start with the query, titles that contain it, titles that hold all its words, and
// last, things where the words appear only in the body.

export interface Searchable {
  title: string;
  /** A task's `ATLAS-12` or a project's `ATLAS`. */
  displayId?: string | null;
  /** Other text, in the order an excerpt should prefer it. */
  other: string[];
}

export function queryWords(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

const EXACT_ID = 100;
const TITLE_STARTS = 80;
const TITLE_CONTAINS = 60;
const TITLE_HAS_WORDS = 40;
const ELSEWHERE = 20;

/** The score of a match, or null when some word appears nowhere. */
export function matchScore(query: string, item: Searchable): number | null {
  const words = queryWords(query);
  if (words.length === 0) return null;
  const phrase = words.join(' ');
  const title = item.title.toLowerCase();
  const id = item.displayId?.toLowerCase() ?? '';
  const everything = [title, id, ...item.other.map((text) => text.toLowerCase())].join('\n');
  if (!words.every((word) => everything.includes(word))) return null;

  if (id !== '' && id === phrase) return EXACT_ID;
  if (title.startsWith(phrase)) return TITLE_STARTS;
  if (title.includes(phrase)) return TITLE_CONTAINS;
  if (words.every((word) => title.includes(word) || id.includes(word))) return TITLE_HAS_WORDS;
  return ELSEWHERE;
}

const BEFORE = 40;
const LENGTH = 120;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * One line to show under the title: where a word missing from the title was found,
 * trimmed around it, or else the start of the first text there is.
 */
export function excerpt(query: string, item: Searchable): string {
  const title = item.title.toLowerCase();
  const missing = queryWords(query).find((word) => !title.includes(word) && !(item.displayId ?? '').toLowerCase().includes(word));
  const texts = item.other.map(oneLine).filter(Boolean);
  if (missing) {
    for (const text of texts) {
      const at = text.toLowerCase().indexOf(missing);
      if (at < 0) continue;
      const start = Math.max(0, at - BEFORE);
      const end = Math.min(text.length, start + LENGTH);
      return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
    }
  }
  const first = texts[0] ?? '';
  return first.length > LENGTH ? `${first.slice(0, LENGTH).trim()}…` : first;
}
