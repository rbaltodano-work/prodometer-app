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
export function previewGit(): Plugin;
