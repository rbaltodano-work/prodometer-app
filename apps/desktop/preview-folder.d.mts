// Types for preview-folder.mjs, which is plain JavaScript because the project has no Node
// type definitions installed.

import type { Plugin } from 'vite';

export const FOLDER_PATH: string;

/** The program, arguments and environment that show the folder window; null when this platform has none. */
export function folderWindowCommand(platform?: string, start?: string): { file: string; args: string[]; env: Record<string, string> } | null;

export function cleanPath(output: string): string | null;

export function chooseFolder(start?: string, options?: { platform?: string; run?: unknown }): Promise<string | null>;

/** The request handler mounted at FOLDER_PATH. */
export function createFolderHandler(choose?: (start: string) => Promise<string | null>, available?: () => boolean): (req: unknown, res: unknown) => Promise<void>;

/** The Vite plugin: shows the system's folder window while the dev server runs. */
export function previewFolder(): Plugin;
