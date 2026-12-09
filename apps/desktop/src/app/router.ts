// A small hash router. The application has a handful of pages and one overlay (the task
// dialog), so a dependency is not warranted. Hash routes also work unchanged when the
// interface is loaded from a file inside the desktop shell.
//
//   #/projects/<id>/tasks?task=<id>
//
// The path selects the page. The query holds state worth keeping in a link, such as
// which task is open.

import { useSyncExternalStore } from 'react';

export interface Route {
  /** Path segments, e.g. `['projects', '<id>', 'tasks']`. Empty for the Overview. */
  segments: string[];
  query: URLSearchParams;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

function snapshot(): string {
  return window.location.hash;
}

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, '');
  const [path = '', search = ''] = raw.split('?', 2);
  return {
    segments: path.split('/').filter(Boolean).map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    }),
    query: new URLSearchParams(search),
  };
}

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, snapshot));
}

/** Builds the `href` for a path such as `/projects/abc`. */
export function href(path: string, query?: Record<string, string | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) if (value) params.set(key, value);
  const search = params.toString();
  return `#${path}${search ? `?${search}` : ''}`;
}

export function navigate(path: string, query?: Record<string, string | null | undefined>): void {
  window.location.hash = href(path, query);
}

/** The current location with some query values changed; `null` removes a value. */
export function hrefWithQuery(route: Route, changes: Record<string, string | null>): string {
  const params = new URLSearchParams(route.query);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const search = params.toString();
  return `#/${route.segments.map(encodeURIComponent).join('/')}${search ? `?${search}` : ''}`;
}

export function setQuery(route: Route, changes: Record<string, string | null>): void {
  window.location.hash = hrefWithQuery(route, changes);
}
