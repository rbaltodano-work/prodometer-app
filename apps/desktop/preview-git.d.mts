// Types for preview-git.mjs, which is plain JavaScript because the project has no Node
// type definitions installed.

import type { Plugin } from 'vite';
import type { StoreRequest, StoreResponse } from './preview-store.mjs';

export const GIT_PATH: string;

export interface FolderStatus {
  state: 'ok' | 'missing' | 'not_repository' | 'unsafe' | 'git_missing' | 'error';
  checkedAt: number;
  message?: string;
  root?: string;
  branch?: string | null;
  headHash?: string | null;
  upstream?: { name: string; ahead: number; behind: number } | null;
  changes?: { staged: number; unstaged: number; untracked: number; conflicted: number };
  recentCommits?: {
    hash: string;
    shortHash: string;
    parents: string[];
    subject: string;
    body: string;
    author: string;
    committedAt: number;
    filesChanged: number;
    insertions: number;
    deletions: number;
  }[];
  remoteUrl?: string | null;
  defaultBranch?: string | null;
}

export const LOG_FORMAT: string;
export function withoutCredentials(url: string | null): string | null;
export function parseStatus(output: string): Record<string, unknown>;
export function parseLog(output: string): NonNullable<FolderStatus['recentCommits']>;
export function readRepository(path: string, now?: number): Promise<FolderStatus>;
export function gitVersion(): Promise<string | null>;
export function createGitHandler(
  read?: (path: string) => Promise<unknown>,
  version?: () => Promise<string | null>,
): (req: StoreRequest, res: StoreResponse) => Promise<void>;
export const DIFF_PATH: string;
export const MAX_DIFF_BYTES: number;
export const MAX_DIFF_FILES: number;
export const MAX_DIFF_LINES: number;
export const MAX_FILE_LINES: number;

export interface DiffLine {
  kind: 'context' | 'added' | 'removed';
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffFile {
  path: string;
  oldPath: string | null;
  change: 'added' | 'removed' | 'modified' | 'renamed';
  binary: boolean;
  insertions: number;
  deletions: number;
  hunks: { header: string; lines: DiffLine[] }[];
  truncated: boolean;
}

export type DiffSource = 'upstream' | 'uncommitted' | 'branch' | 'commit';
export const DIFF_SOURCES: DiffSource[];

export interface FolderDiff {
  source: DiffSource;
  state: 'ok' | 'no_upstream' | 'no_base' | 'no_commits' | 'no_commit' | 'too_large' | 'git_missing' | 'error';
  checkedAt: number;
  message: string | null;
  base: string | null;
  baseHash: string | null;
  fetchedAt: number | null;
  files: DiffFile[];
  omittedFiles: number;
  unstaged: number;
  untracked: number;
  commit: NonNullable<FolderStatus['recentCommits']>[number] | null;
}

export interface DiffRequest {
  source?: DiffSource;
  commit?: string;
  ignoreWhitespace?: boolean;
}

export function diffArguments(global: string[], command: string[], revisions: string[], options?: { ignoreWhitespace?: boolean }): string[];
export function filterOverrides(configNames: string): string[] | null;
export function unquotePath(text: string): string;
export function parseDiff(output: string, limits?: { maxFiles?: number; maxLines?: number; maxFileLines?: number }): { files: DiffFile[]; omittedFiles: number };
export function readDiff(root: string, now?: number, request?: DiffRequest): Promise<FolderDiff>;
export function createDiffHandler(
  dataDir: string,
  read?: (root: string, now: number, request: DiffRequest) => Promise<unknown>,
): (req: StoreRequest, res: StoreResponse) => Promise<void>;
export function previewGit(dataDir?: string): Plugin;
