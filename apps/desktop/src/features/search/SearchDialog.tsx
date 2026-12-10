// Search across the workspace: projects, tasks, communications and context records.
//
// The field is a combobox over a list of results. The arrow keys move the choice, Enter
// opens it, Esc closes the panel. Results come from ProdometerClient.search; this screen
// only decides where each kind of result opens.

import { useDeferredValue, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { BookText, FolderKanban, MessageSquare, Search, SquareCheck, type LucideIcon } from 'lucide-react';
import { useLoad } from '../../app/client';
import { href, hrefWithQuery, type Route } from '../../app/router';
import type { SearchKind, SearchResult } from '../../domain/types';
import { ErrorNote } from '../../ui/components';

const KIND_LABEL: Record<SearchKind, string> = {
  project: 'Project',
  task: 'Task',
  communication: 'Communication',
  context: 'Context',
};

const KIND_ICON: Record<SearchKind, LucideIcon> = {
  project: FolderKanban,
  task: SquareCheck,
  communication: MessageSquare,
  context: BookText,
};

/** Where a result opens. A task opens over the current page, as it does from a board. */
export function resultHref(result: SearchResult, route: Route): string {
  switch (result.kind) {
    case 'project':
      return href(`/projects/${result.id}`);
    case 'task':
      return hrefWithQuery(route, { task: result.id });
    case 'context':
      return href(`/projects/${result.projectId ?? ''}/context`);
    case 'communication':
      return result.projectId ? href(`/projects/${result.projectId}/communications`) : href('/inbox');
  }
}

export function SearchDialog({ route, onClose }: { route: Route; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  const results = useLoad(['search', query], (c) => c.search(query), { enabled: query !== '', keepPrevious: true });
  const items = query === '' ? [] : (results.data ?? []);
  const [active, setActive] = useState(0);
  // Closing plays the entrance backwards (.leaving in base.css), then unmounts.
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || element.open) return;
    if (typeof element.showModal === 'function') element.showModal();
    else element.setAttribute('open', '');
  }, []);

  // A new set of results starts the choice at the best match.
  useEffect(() => setActive(0), [results.data, query]);

  // Under reduced motion no animation runs, so no animationend arrives: close on time.
  // Held in a ref so a parent re-render, which passes a new onClose, does not restart the timer.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => onCloseRef.current(), 240);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const close = () => setLeaving(true);

  function open(result: SearchResult) {
    window.location.hash = resultHref(result, route);
    close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (leaving) {
      event.preventDefault();
      return;
    }
    // Handled here as well as by the dialog's cancel event, which not every engine fires.
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (items.length === 0) return;
    const moves: Partial<Record<string, number>> = { ArrowDown: active + 1, ArrowUp: active - 1 };
    const to = moves[event.key];
    if (to !== undefined) {
      event.preventDefault();
      setActive((to + items.length) % items.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const chosen = items[active];
      if (chosen) open(chosen);
    }
  }

  const optionId = (index: number) => `${listId}-${index}`;

  return (
    <dialog
      ref={ref}
      className={leaving ? 'dialog search-dialog leaving' : 'dialog search-dialog'}
      aria-label="Search"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
      onAnimationEnd={(event) => {
        if (leaving && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="search-field">
        <Search className="search-field-icon" aria-hidden="true" />
        <input
          className="search-input"
          type="text"
          role="combobox"
          aria-label="Search"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={items.length > 0 ? optionId(active) : undefined}
          placeholder="Search projects, tasks, communications and context"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>

      <div className="search-body">
        <ErrorNote error={results.error} />
        {query === '' ? <div className="empty">Type a word from a title, a description, a note or a task number such as ATLAS-12.</div> : null}
        {query !== '' && results.data && items.length === 0 ? <div className="empty">Nothing matches “{query}”.</div> : null}
        <ul className="rows search-results" id={listId} role="listbox" aria-label="Results">
          {items.map((result, index) => {
            const Icon = KIND_ICON[result.kind];
            return (
              <li
                key={`${result.kind}-${result.id}`}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                className="row search-result"
                // Keep focus in the field; the click opens the result.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => (index === active ? undefined : setActive(index))}
                onClick={() => open(result)}
              >
                <Icon className="search-result-icon" aria-hidden="true" />
                <div className="row-main">
                  <div className="row-title">
                    {result.kind === 'task' && result.displayId ? <span className="mono faint search-result-id">{result.displayId}</span> : null}
                    {result.title}
                  </div>
                  {result.excerpt ? <div className="row-sub">{result.excerpt}</div> : null}
                </div>
                <div className="row-meta">
                  <span className="faint">{result.kind === 'project' ? KIND_LABEL.project : [KIND_LABEL[result.kind], result.projectName].filter(Boolean).join(' · ')}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="search-foot" aria-hidden="true">
        <span>
          <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> to choose
        </span>
        <span>
          <kbd className="kbd">Enter</kbd> to open
        </span>
        <span>
          <kbd className="kbd">Esc</kbd> to close
        </span>
      </div>
    </dialog>
  );
}
