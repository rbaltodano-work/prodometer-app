// Markdown files in linked repositories, for the stand-in's repository documents.
//
// In the browser preview the dev server reads and writes them (preview-documents.mjs);
// without the dev server there is none, and the Context tab says so. Tests use
// memoryDocumentFiles, a set of files held in memory.
//
// The server finds a repository's folder in the saved workspace data, never in the
// request, so a repository linked a moment ago must be saved before it can be read:
// `beforeEach` (the file store's flush) runs before every request.

import { outline } from '../../../markdown-outline.mjs';
import type { DocumentOutline } from '../../domain/types';
import { ProdometerError } from '../client';

export interface DocumentFileInfo {
  path: string;
  size: number;
  modifiedAt: number;
  hash: string;
  /** Present in a scan's results. */
  outline?: DocumentOutline;
}

export interface DocumentFileContent extends DocumentFileInfo {
  content: string;
  lineEndings: 'lf' | 'crlf';
}

export interface DocumentFiles {
  /** Every Markdown file in the repository, each with its outline. */
  scan(workspaceId: string, repositoryId: string): Promise<DocumentFileInfo[]>;
  /** The file's text with LF endings, or null when it is not there any more. */
  read(workspaceId: string, repositoryId: string, path: string): Promise<DocumentFileContent | null>;
  /** Writes the file if its hash is still `baseHash`; otherwise throws a conflict and writes nothing. */
  write(workspaceId: string, repositoryId: string, path: string, content: string, baseHash: string): Promise<DocumentFileContent>;
}

export const DOCUMENTS_PATH = '/__prodometer/documents';
const HEADERS = { 'x-prodometer-store': '1' };

type Fetch = typeof fetch;

async function problem(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === 'string') return body.error;
  } catch {
    // Keep the status.
  }
  return `The dev server answered ${response.status}.`;
}

/** The dev server's documents, or null when no dev server offers them (a static build). */
export async function openDocumentFiles(beforeEach: () => Promise<unknown> = async () => undefined, fetchImpl: Fetch = (input, init) => fetch(input, init)): Promise<DocumentFiles | null> {
  // A request that names nothing is answered { available: true } by a server with the
  // plugin, and with the page's index.html by one without it.
  try {
    const probe = await fetchImpl(DOCUMENTS_PATH, { headers: HEADERS, cache: 'no-store' });
    if (!probe.ok || !(probe.headers.get('Content-Type') ?? '').includes('application/json')) return null;
  } catch {
    return null;
  }

  const url = (workspaceId: string, repositoryId: string, path?: string) => {
    const params = new URLSearchParams({ workspace: workspaceId, repository: repositoryId });
    if (path !== undefined) params.set('path', path);
    return `${DOCUMENTS_PATH}?${params}`;
  };

  async function request(target: string, init: RequestInit = {}): Promise<Response> {
    await beforeEach();
    try {
      return await fetchImpl(target, { cache: 'no-store', ...init, headers: { ...HEADERS, ...(init.headers as Record<string, string> | undefined) } });
    } catch {
      throw new ProdometerError('unavailable', 'The dev server did not answer, so the file could not be reached. Is it still running?');
    }
  }

  return {
    async scan(workspaceId, repositoryId) {
      const response = await request(url(workspaceId, repositoryId));
      if (!response.ok) throw new ProdometerError(response.status === 404 ? 'not_found' : 'unavailable', await problem(response));
      return ((await response.json()) as { files: DocumentFileInfo[] }).files;
    },
    async read(workspaceId, repositoryId, path) {
      const response = await request(url(workspaceId, repositoryId, path));
      if (response.status === 404) return null;
      if (!response.ok) throw new ProdometerError(response.status === 400 ? 'invalid_input' : 'unavailable', await problem(response));
      return (await response.json()) as DocumentFileContent;
    },
    async write(workspaceId, repositoryId, path, content, baseHash) {
      const response = await request(url(workspaceId, repositoryId, path), {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'x-prodometer-base': baseHash },
        body: content,
      });
      if (response.status === 409) throw new ProdometerError('conflict', await problem(response));
      if (response.status === 404) throw new ProdometerError('not_found', await problem(response));
      if (!response.ok) throw new ProdometerError('unavailable', await problem(response));
      const saved = (await response.json()) as DocumentFileInfo;
      return { ...saved, content, lineEndings: 'lf' };
    },
  };
}

/** Files held in memory, for tests: `files.set(repositoryId, { path: text })`. */
export function memoryDocumentFiles(initial: Record<string, Record<string, string>> = {}, now: () => number = () => Date.now()) {
  const repos = new Map<string, Map<string, { text: string; modifiedAt: number }>>();
  for (const [repo, files] of Object.entries(initial)) repos.set(repo, new Map(Object.entries(files).map(([path, text]) => [path, { text, modifiedAt: now() }])));
  const hash = (text: string) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return `${h.toString(16)}-${text.length}`;
  };
  const info = (path: string, file: { text: string; modifiedAt: number }): DocumentFileContent => ({ path, size: file.text.length, modifiedAt: file.modifiedAt, hash: hash(file.text), content: file.text, lineEndings: 'lf' });
  const repo = (id: string) => repos.get(id) ?? fail(id);
  const fail = (id: string): never => {
    throw new ProdometerError('not_found', `No repository ${id} on disk.`);
  };

  const files: DocumentFiles & {
    /** Changes a file the way an editor or agent outside Prodometer would. */
    edit(repositoryId: string, path: string, text: string | null): void;
    text(repositoryId: string, path: string): string | undefined;
  } = {
    async scan(_workspaceId, repositoryId) {
      const known = [...repo(repositoryId).keys()];
      return [...repo(repositoryId)].sort(([a], [b]) => a.localeCompare(b)).map(([path, file]) => {
        const { content: _content, lineEndings: _endings, ...rest } = info(path, file);
        return { ...rest, outline: outline(file.text, path, known) };
      });
    },
    async read(_workspaceId, repositoryId, path) {
      const file = repo(repositoryId).get(path);
      return file ? info(path, file) : null;
    },
    async write(_workspaceId, repositoryId, path, content, baseHash) {
      const file = repo(repositoryId).get(path);
      if (!file) throw new ProdometerError('not_found', `${path} is not in the repository any more.`);
      if (hash(file.text) !== baseHash) throw new ProdometerError('conflict', `${path} changed on disk after you opened it. Nothing was written.`);
      const next = { text: content, modifiedAt: now() };
      repo(repositoryId).set(path, next);
      return info(path, next);
    },
    edit(repositoryId, path, text) {
      if (!repos.has(repositoryId)) repos.set(repositoryId, new Map());
      if (text === null) repo(repositoryId).delete(path);
      else repo(repositoryId).set(path, { text, modifiedAt: now() });
    },
    text: (repositoryId, path) => repos.get(repositoryId)?.get(path)?.text,
  };
  return files;
}
