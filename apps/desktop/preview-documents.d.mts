// Types for preview-documents.mjs, which is plain JavaScript because the project has no
// Node type definitions installed.

import type { Plugin } from 'vite';
import type { MarkdownOutline } from './markdown-outline.mjs';
import type { StoreRequest, StoreResponse } from './preview-store.mjs';

export const DOCUMENTS_PATH: string;
export const MAX_FILE: number;
export const SKIPPED_FOLDERS: Set<string>;

export interface DocumentFile {
  path: string;
  size: number;
  modifiedAt: number;
  hash: string;
}

export interface ScannedFile extends DocumentFile {
  outline: MarkdownOutline;
}

export function hashOf(bytes: Uint8Array | string): string;
export function checkRelativePath(path: string | null): string;
export function repositoryRoot(dataDir: string, workspaceId: string | null, repositoryId: string | null): Promise<string>;
export function decode(bytes: Uint8Array): { text: string; bom: boolean; lineEndings: 'lf' | 'crlf' };
export function encode(text: string, original: { bom: boolean; lineEndings: 'lf' | 'crlf' }): Uint8Array;
export function scan(root: string): Promise<ScannedFile[]>;
export function createDocumentsHandler(dataDir: string): (req: StoreRequest, res: StoreResponse) => Promise<void>;
export function previewDocuments(dataDir?: string): Plugin;
