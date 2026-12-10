// Types for preview-store.mjs, which is plain JavaScript because the project has no
// Node type definitions installed.

import type { Plugin } from 'vite';

export const STORE_PATH: string;
export const STORE_HEADER: string;
export const BASE_HEADER: string;
export function versionOf(value: string): string;

export function defaultDataDir(env?: Record<string, string | undefined>): string;

export interface StoreRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  on(event: string, listener: (...args: never[]) => void): unknown;
  destroy(): void;
}

export interface StoreResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body: string): unknown;
}

export function refusal(req: Pick<StoreRequest, 'headers'>): string | null;
export function createStoreHandler(dir: string): (req: StoreRequest, res: StoreResponse) => Promise<void>;
export function previewStore(dir?: string): Plugin;
