// How the repository files shown on the Context tab relate to each other: which files each
// links to or names, and which link to it. Read from each file's outline; never stored.

import type { ContextDocument } from '../../domain/types';

export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
/** Instruction files first, then each folder's README, then by name. */
export const rank = (d: ContextDocument) => (d.kind === 'agents_md' ? 0 : /^readme\.md$/i.test(fileName(d.path)) ? 1 : 2);

/** The repository's folders holding `documents`, the root first, then by name. */
export function foldersOf(documents: ContextDocument[]): string[] {
  return [...new Set(documents.map((d) => folderOf(d.path)))].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
}

export interface Relations {
  /** Files shown here that this one links to or names. */
  to: ContextDocument[];
  /** Files in the repository it links to that are not shown here. */
  notShown: string[];
  /** Files shown here that link to or name this one. */
  from: ContextDocument[];
}

/** How one document relates to the others shown from the same repository. */
export function relationsOf(document: ContextDocument, documents: ContextDocument[]): Relations {
  const others = documents.filter((d) => d.repositoryId === document.repositoryId && d.id !== document.id);
  const byPath = new Map(others.map((d) => [d.path, d]));
  const links = document.outline?.links ?? [];
  return {
    to: links.flatMap((path) => byPath.get(path) ?? []),
    notShown: links.filter((path) => !byPath.has(path) && path !== document.path),
    from: others.filter((d) => d.outline?.links.includes(document.path)),
  };
}

/** How a document relates to the one being pointed at. */
export type Tie = 'self' | 'to' | 'from' | 'both';

export function tieTo(traced: ContextDocument | null, document: ContextDocument): Tie | null {
  if (!traced || traced.repositoryId !== document.repositoryId) return null;
  if (traced.id === document.id) return 'self';
  const out = traced.outline?.links.includes(document.path) ?? false;
  const back = document.outline?.links.includes(traced.path) ?? false;
  return out && back ? 'both' : out ? 'to' : back ? 'from' : null;
}

export function tieLabel(tie: Tie, traced: ContextDocument): string {
  const name = fileName(traced.path);
  if (tie === 'both') return `Links both ways with ${name}`;
  if (tie === 'to') return `Linked from ${name}`;
  if (tie === 'from') return `Links to ${name}`;
  return '';
}

export function linkSummary(relations: Relations): string {
  const parts = [relations.to.length ? `Links to ${relations.to.length}` : null, relations.from.length ? `linked from ${relations.from.length}` : null].filter(Boolean) as string[];
  if (parts.length === 0) return 'No links to the other files';
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
