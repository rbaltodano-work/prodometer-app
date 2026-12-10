// The shape of a Markdown file, for showing it as a page: its title, its opening paragraph,
// its section headings, and the other Markdown files in the same repository it points to.
//
// Used by the dev server when it lists a repository's files (preview-documents.mjs) and by
// the in-memory files that tests use. It only reads text; nothing here touches the disk.

const MAX_SUMMARY = 240;
const MAX_HEADINGS = 8;

/** Inline Markdown reduced to the words a reader sees. */
export function plainText(markdown) {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\[[^\]]*\]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

function shorten(text) {
  if (text.length <= MAX_SUMMARY) return text;
  const cut = text.slice(0, MAX_SUMMARY);
  const space = cut.lastIndexOf(' ');
  return `${(space > MAX_SUMMARY / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

/** A line that reads as running text, not a table, a list, a badge row or markup. */
function isProse(line) {
  const trimmed = line.trim();
  if (/^(<|\||[-*+] |\d+[.)] |!\[|\[!\[|---|===|\[[^\]]+\]:)/.test(trimmed)) return false;
  return plainText(trimmed.replace(/^>\s?/, '')).length > 0;
}

/**
 * `target` resolved against the folder of `from` (or the repository root when it starts
 * with "/"), as a repository-relative path; null when it leaves the repository.
 */
export function resolveLink(from, target) {
  const parts = target.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(segment);
  }
  return parts.length ? parts.join('/') : null;
}

function cleanTarget(raw) {
  let target = raw.trim().replace(/^<|>$/g, '').replace(/[#?].*$/, '');
  if (target === '' || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) return null;
  try {
    target = decodeURIComponent(target);
  } catch {
    // Keep it as written.
  }
  return /\.md$/i.test(target) ? target.replaceAll('\\', '/') : null;
}

/**
 * @param {string} text The file's text.
 * @param {string} path Its repository-relative path.
 * @param {Iterable<string>} known Every Markdown file in the repository, repository-relative.
 */
export function outline(text, path, known) {
  const byLowerCase = new Map();
  for (const file of known) byLowerCase.set(file.toLowerCase(), file);
  const find = (candidate) => (candidate ? byLowerCase.get(candidate.toLowerCase()) ?? null : null);

  const lines = text.replace(/^﻿/, '').replaceAll('\r\n', '\n').split('\n');
  let start = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
    if (end > 0) start = end + 1;
  }

  let title = null;
  let summary = null;
  const headings = [];
  const links = new Set();
  let paragraph = [];
  let fence = null;
  let comment = false;

  const flush = () => {
    if (summary === null && paragraph.length) {
      const words = plainText(paragraph.join(' ').replace(/^>\s?/gm, ''));
      if (words.length >= 12) summary = shorten(words);
    }
    paragraph = [];
  };
  const link = (raw, relativeOnly) => {
    const target = cleanTarget(raw);
    if (!target) return;
    const found = find(resolveLink(path, target)) ?? (relativeOnly ? null : find(resolveLink('', target)));
    if (found && found !== path) links.add(found);
  };

  for (let index = start; index < lines.length; index++) {
    const line = lines[index];
    const fenceMark = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMark && fenceMark[1][0] === fence[0] && fenceMark[1].length >= fence.length) fence = null;
      continue;
    }
    if (fenceMark) {
      flush();
      fence = fenceMark[1];
      continue;
    }
    if (comment) {
      if (line.includes('-->')) comment = false;
      continue;
    }
    if (/^\s*<!--/.test(line) && !line.includes('-->')) {
      flush();
      comment = true;
      continue;
    }

    // Links written as links resolve from this file's folder, as GitHub resolves them.
    for (const match of line.matchAll(/\]\(\s*(<[^>]*>|[^)\s]+)/g)) link(match[1], true);
    const definition = /^\s{0,3}\[[^\]]+\]:\s*(\S+)/.exec(line);
    if (definition) link(definition[1], true);
    // A file named in the text, such as `docs/plan.md`: from this folder, else from the root.
    for (const match of line.matchAll(/(?<![\w/.\-\]])((?:\.{1,2}\/)*[\w.-]+(?:\/[\w.-]+)*\.md)(?![\w/-])/gi)) link(match[1], false);

    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      const words = plainText(heading[2]);
      if (!words) continue;
      if (heading[1].length === 1 && title === null) title = words;
      else if (heading[1].length === 2 && headings.length < MAX_HEADINGS) headings.push(words);
      continue;
    }
    if (line.trim() === '') flush();
    else if (summary === null && isProse(line)) paragraph.push(line.trim());
    else flush();
  }
  flush();

  return { title, summary, headings, links: [...links].sort((a, b) => a.localeCompare(b)) };
}
