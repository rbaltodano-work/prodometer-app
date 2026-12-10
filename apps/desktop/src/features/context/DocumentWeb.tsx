// The repository files as a web of their links, drawn like the folder picker in inVectus: a
// dotted canvas on which the instruction files sit at the left and the files they link to
// branch out to the right, one column per link followed, on curved lines.
//
// Labels flicker in, roughly left to right. Choosing a file lights it and then the files it
// links to; the files that link to it are outlined, on dashed lines; the rest drops back.
// Open shows the chosen file; double-clicking a label opens it too. The canvas can be dragged
// to look around; every label is also reached with Tab, which scrolls it into view, so
// nothing needs the pointer.

import { FileText, ScrollText } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { ContextDocument } from '../../domain/types';
import { plural } from '../../ui/format';
import { curve, layoutTree, linksOut, type Placed, type TreeItem, type TreeLink } from '../../ui/linkTree';
import { fileName, folderOf, foldersOf, rank, relationsOf } from './documentRelations';

const ROW = 40;
const PAD = 28;
const GAP = 64;
const LABEL_HEIGHT = 30;
/** Until a label is drawn and measured, a rough width from its text. */
const estimate = (text: string) => Math.min(320, Math.round(48 + text.length * 7.2));

/** A small, stable number from a text, so the flicker's timing is the same on every render. */
function jitter(text: string, range: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h % range;
}

/** When a label flickers in: deeper columns later, so the tree appears left to right. */
const enterDelay = (p: Placed) => 80 + p.depth * 110 + jitter(p.id, 380);

const folderPrefix = (d: ContextDocument) => (folderOf(d.path) ? `${folderOf(d.path)}/` : '');

export function DocumentWeb({ documents, onOpen }: { documents: ContextDocument[]; onOpen: (document: ContextDocument) => void }) {
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [widths, setWidths] = useState<Map<string, number>>(new Map());
  const [fades, setFades] = useState({ right: false, bottom: false });
  const scroller = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);

  // In reading order: repository, folder (root first), instruction files, READMEs, then by name.
  const ordered = useMemo(() => {
    const repositories = [...new Set(documents.map((d) => d.repositoryId))];
    return repositories.flatMap((repositoryId) => {
      const inRepository = documents.filter((d) => d.repositoryId === repositoryId);
      return foldersOf(inRepository).flatMap((folder) => inRepository.filter((d) => folderOf(d.path) === folder).sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path)));
    });
  }, [documents]);
  const byId = useMemo(() => new Map(ordered.map((d) => [d.id, d])), [ordered]);

  const links = useMemo<TreeLink[]>(() => {
    const byPath = new Map(ordered.map((d) => [`${d.repositoryId}\u0000${d.path}`, d.id]));
    return ordered.flatMap((d) =>
      (d.outline?.links ?? []).flatMap((path) => {
        const to = byPath.get(`${d.repositoryId}\u0000${path}`);
        return to ? [{ from: d.id, to }] : [];
      }),
    );
  }, [ordered]);

  const items = useMemo<TreeItem[]>(() => ordered.map((d) => ({ id: d.id, width: widths.get(d.id) ?? estimate(`${folderPrefix(d)}${fileName(d.path)} 99`) })), [ordered, widths]);
  const out = useMemo(() => linksOut(items, links), [items, links]);
  const tree = useMemo(
    () =>
      layoutTree(
        items,
        links,
        ordered.filter((d) => d.kind === 'agents_md').map((d) => d.id),
        { row: ROW, pad: PAD, gap: GAP, height: LABEL_HEIGHT },
      ),
    [items, links, ordered],
  );
  const placedById = new Map(tree.placed.map((p) => [p.id, p]));

  // Labels size to their text; once drawn, their widths set the columns (before paint).
  useLayoutEffect(() => {
    const measured = new Map<string, number>();
    world.current?.querySelectorAll<HTMLElement>('[data-id]').forEach((element) => {
      if (element.offsetWidth > 0) measured.set(element.dataset.id!, element.offsetWidth);
    });
    if (measured.size && [...measured].some(([id, width]) => widths.get(id) !== width)) setWidths(measured);
  }, [ordered, widths]);

  // The canvas fades out at an edge while there is more beyond it.
  const measure = () => {
    const element = scroller.current;
    if (!element) return;
    const next = { right: element.scrollLeft < element.scrollWidth - element.clientWidth - 2, bottom: element.scrollTop < element.scrollHeight - element.clientHeight - 2 };
    setFades((now) => (now.right === next.right && now.bottom === next.bottom ? now : next));
  };
  useLayoutEffect(measure, [tree.width, tree.height]);

  const chosen = chosenId ? (byId.get(chosenId) ?? null) : null;
  const linksTo = new Set(chosen ? (out.get(chosen.id) ?? []) : []);
  const linkedFrom = new Set(chosen ? ordered.filter((d) => d.id !== chosen.id && out.get(d.id)?.includes(chosen.id)).map((d) => d.id) : []);
  /** The chosen file, then the files it links to, then the files that link to it. */
  const level = (id: string) => (id === chosen?.id ? 0 : linksTo.has(id) ? 1 : linkedFrom.has(id) ? 2 : null);
  const state = (id: string) => (!chosen ? undefined : level(id) === null ? 'dim' : level(id) === 2 ? 'from' : 'lit');

  // A tree line belongs to the file it leads into. When a file is chosen, its own links are
  // drawn over the tree, whether the tree draws them or not.
  const lines: Array<{ key: string; d: string; state?: 'lit' | 'from' | 'dim'; enter: number; light: number }> = [];
  const own = (from: string, to: string) => chosen !== null && ((from === chosen.id && linksTo.has(to)) || (to === chosen.id && linkedFrom.has(from)));
  for (const p of tree.placed) {
    if (!p.parent || own(p.parent, p.id)) continue;
    lines.push({ key: `${p.parent}>${p.id}`, d: curve(placedById.get(p.parent)!, p), state: chosen ? 'dim' : undefined, enter: enterDelay(p) - 40, light: 0 });
  }
  if (chosen) {
    const at = placedById.get(chosen.id)!;
    for (const id of linksTo) lines.push({ key: `${chosen.id}>${id}`, d: curve(at, placedById.get(id)!), state: 'lit', enter: 0, light: 90 });
    for (const id of linkedFrom) lines.push({ key: `${id}>${chosen.id}`, d: curve(placedById.get(id)!, at), state: 'from', enter: 0, light: 270 });
  }
  const repositories = [...new Set(ordered.map((d) => d.repositoryName))];
  const notShown = chosen ? relationsOf(chosen, documents).notShown.length : 0;

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !scroller.current) return;
    drag.current = { x: event.clientX, y: event.clientY, left: scroller.current.scrollLeft, top: scroller.current.scrollTop, moved: false };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const element = scroller.current;
    if (!d || !element) return;
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved && typeof element.setPointerCapture === 'function') element.setPointerCapture(event.pointerId);
    d.moved = true;
    element.scrollLeft = d.left - dx;
    element.scrollTop = d.top - dy;
  }
  function onPointerUp() {
    // Cleared after the click that ends a drag has been seen, so a drag does not also choose.
    setTimeout(() => (drag.current = null), 0);
  }
  const dragged = () => drag.current?.moved === true;

  function choose(document: ContextDocument) {
    if (dragged()) return;
    setChosenId(document.id === chosenId ? null : document.id);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && chosenId) {
      event.stopPropagation();
      setChosenId(null);
    }
  }

  return (
    <div className="doc-web-wrap" onKeyDown={onKeyDown}>
      <div className="doc-web-frame">
        <div
          ref={scroller}
          className="doc-web"
          data-choosing={chosen ? 'true' : undefined}
          data-fade-right={fades.right ? 'true' : undefined}
          data-fade-bottom={fades.bottom ? 'true' : undefined}
          onScroll={measure}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={(event) => {
            if ((event.target === event.currentTarget || event.target === world.current) && !dragged()) setChosenId(null);
          }}
        >
          <div ref={world} className="doc-web-world" style={{ width: tree.width, height: tree.height }}>
            <svg className="doc-web-lines" width={tree.width} height={tree.height} aria-hidden="true">
              {lines.map((line) => (
                <path key={line.key} className="doc-web-line" data-state={line.state} d={line.d} style={{ '--enter-delay': `${line.enter}ms`, '--lit-delay': `${line.light}ms` } as CSSProperties} />
              ))}
            </svg>
            {tree.placed.map((p) => {
              const document = byId.get(p.id)!;
              const count = out.get(p.id)?.length ?? 0;
              const Icon = document.kind === 'agents_md' ? ScrollText : FileText;
              const step = level(p.id) ?? 0;
              return (
                <button
                  key={p.id}
                  data-id={p.id}
                  type="button"
                  className="doc-web-node"
                  data-kind={document.kind}
                  data-root={p.depth === 0 ? 'true' : undefined}
                  data-state={state(p.id)}
                  data-missing={document.isMissing ? 'true' : undefined}
                  aria-label={document.path}
                  aria-pressed={p.id === chosenId}
                  title={document.outline?.title ? `${document.path}: ${document.outline.title}` : document.path}
                  style={
                    {
                      left: p.x,
                      top: p.y,
                      '--enter-delay': `${enterDelay(p)}ms`,
                      '--lit-delay': `${step * 180 + (step === 0 ? 0 : jitter(p.id, 60))}ms`,
                    } as CSSProperties
                  }
                  onClick={() => choose(document)}
                  onDoubleClick={() => {
                    if (!document.isMissing) onOpen(document);
                  }}
                >
                  <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
                  <span className="doc-web-name">
                    {folderPrefix(document) ? <span className="doc-web-folder">{folderPrefix(document)}</span> : null}
                    {fileName(document.path)}
                  </span>
                  {count ? (
                    <span className="doc-web-count" aria-hidden="true">
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
        <span className="doc-web-hint">Choose a file to see its links · double-click to open it · drag to look around</span>
        <span className="doc-web-where mono">{repositories.join(' · ')}</span>
      </div>

      <div className="doc-web-foot">
        <span className="doc-web-pick" aria-live="polite">
          {chosen ? (
            <>
              <span className="doc-web-pick-name mono">{chosen.path}</span>
              {chosen.isMissing
                ? ' is not in the repository any more'
                : `: links to ${plural(linksTo.size, 'file')} · linked from ${plural(linkedFrom.size, 'file')}`}
              {notShown ? <span className="faint"> · also names {plural(notShown, 'file')} not shown here</span> : null}
            </>
          ) : (
            'Each file hangs from the first file that links to it. The number on a file is how many files it links to.'
          )}
        </span>
        {chosen ? (
          <button className="button button-quiet button-small" type="button" onClick={() => setChosenId(null)}>
            Clear
          </button>
        ) : null}
        <button className="button button-primary button-small" type="button" disabled={!chosen || chosen.isMissing} onClick={() => chosen && onOpen(chosen)}>
          Open
        </button>
      </div>
    </div>
  );
}
