// The repository files as a web of their links, drawn like the folder picker in inVectus: a
// dotted canvas on which the instruction files sit at the left and the files they link to
// stand in columns to the right, a few to a column, with every link drawn (see linkLayout).
//
// Every line is dotted, and its dots flow the way the link goes: out of the file that links
// and into the file it links to. Most run left to right; a link back runs right to left.
// Choosing a file lights it, the files it links to and those lines, and outlines the files
// that link to it; the rest drops back and its lines stand still.
// Open shows the chosen file; double-clicking a label opens it too.
//
// Getting around: drag to pan, Ctrl+scroll (or a pinch) to zoom at the pointer, or the zoom
// buttons in the corner. From the keyboard, Tab moves between files and pans each into view;
// on the canvas the arrow keys pan, + and − zoom, 0 returns to 100% and F fits it all. R puts
// the view back as it opened, on the canvas or with the pointer anywhere over it; there it
// comes before the window's own R (capture a request).

import { FileText, Maximize, Minus, Plus, ScrollText } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { ContextDocument } from '../../domain/types';
import { isTyping } from '../../app/shortcuts';
import { MAX_SCALE, MIN_SCALE, ZOOM_STEP, clampCamera, fitCamera, revealRect, wheelFactor, zoomAt, type Camera } from '../../ui/camera';
import { plural } from '../../ui/format';
import { layoutLinks, linksOut, type LayoutItem, type LayoutLink } from '../../ui/linkLayout';
import { fileName, folderOf, foldersOf, rank, relationsOf } from './documentRelations';

const PAD = 28;
const LABEL_HEIGHT = 30;
/** The canvas is as tall as the drawing at 100%, within these. */
const MIN_HEIGHT = 240;
const MAX_HEIGHT = 560;
/** The dotted grid's spacing at 100%. */
const GRID = 12;
/** Fitting keeps the files clear of the repository name above and the hint and zoom buttons below. */
const FIT_INSET = { top: 28, right: 8, bottom: 40, left: 8 };
/** The hint in the corner, a phrase at a time, so a narrow canvas wraps it between phrases. */
const HINTS = ['Choose a file to see its links', 'double-click to open it', 'drag to pan', 'Ctrl+scroll to zoom', 'R to reset'];
/** The view as the web opens: its top-left corner at 100%. */
const START: Camera = { x: 0, y: 0, scale: 1 };
/** How far an arrow key pans; with Shift, three times as far. */
const PAN_STEP = 60;
/** Until a label is drawn and measured, a rough width from its text. */
const estimate = (text: string) => Math.min(320, Math.round(48 + text.length * 7.2));

const folderPrefix = (d: ContextDocument) => (folderOf(d.path) ? `${folderOf(d.path)}/` : '');

export function DocumentWeb({ documents, onOpen }: { documents: ContextDocument[]; onOpen: (document: ContextDocument) => void }) {
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [widths, setWidths] = useState<Map<string, number>>(new Map());
  const [camera, setCameraState] = useState<Camera>(START);
  /** A button or key moved the camera, so it glides; a drag or the wheel follows at once. */
  const [glide, setGlide] = useState(false);
  const [view, setView] = useState({ width: 0, height: 0 });
  const canvas = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; from: Camera; moved: boolean } | null>(null);

  // In reading order: repository, folder (root first), instruction files, READMEs, then by name.
  const ordered = useMemo(() => {
    const repositories = [...new Set(documents.map((d) => d.repositoryId))];
    return repositories.flatMap((repositoryId) => {
      const inRepository = documents.filter((d) => d.repositoryId === repositoryId);
      return foldersOf(inRepository).flatMap((folder) => inRepository.filter((d) => folderOf(d.path) === folder).sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path)));
    });
  }, [documents]);
  const byId = useMemo(() => new Map(ordered.map((d) => [d.id, d])), [ordered]);

  const links = useMemo<LayoutLink[]>(() => {
    const byPath = new Map(ordered.map((d) => [`${d.repositoryId}\u0000${d.path}`, d.id]));
    return ordered.flatMap((d) =>
      (d.outline?.links ?? []).flatMap((path) => {
        const to = byPath.get(`${d.repositoryId}\u0000${path}`);
        return to ? [{ from: d.id, to }] : [];
      }),
    );
  }, [ordered]);

  const items = useMemo<LayoutItem[]>(() => ordered.map((d) => ({ id: d.id, width: widths.get(d.id) ?? estimate(`${folderPrefix(d)}${fileName(d.path)} 99`) })), [ordered, widths]);
  const out = useMemo(() => linksOut(items, links), [items, links]);
  const layout = useMemo(
    () =>
      layoutLinks(
        items,
        links,
        ordered.filter((d) => d.kind === 'agents_md').map((d) => d.id),
        { labelHeight: LABEL_HEIGHT, pad: PAD },
      ),
    [items, links, ordered],
  );

  // Labels size to their text; once drawn, their widths set the columns (before paint).
  useLayoutEffect(() => {
    const measured = new Map<string, number>();
    world.current?.querySelectorAll<HTMLElement>('[data-id]').forEach((element) => {
      if (element.offsetWidth > 0) measured.set(element.dataset.id!, element.offsetWidth);
    });
    if (measured.size && [...measured].some(([id, width]) => widths.get(id) !== width)) setWidths(measured);
  }, [ordered, widths]);

  // The view's size, for keeping the drawing in it and for fitting.
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const read = () => setView((now) => (now.width === element.clientWidth && now.height === element.clientHeight ? now : { width: element.clientWidth, height: element.clientHeight }));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const content = { width: layout.width, height: layout.height };
  const move = (next: Camera, smoothly: boolean) => {
    setGlide(smoothly);
    setCameraState(clampCamera(next, content, view));
  };
  const centre = { x: view.width / 2, y: view.height / 2 };
  const zoomBy = (factor: number) => move(zoomAt(camera, factor, centre), true);
  const fit = () => move(fitCamera(content, view, 1, FIT_INSET), true);
  const actual = () => move(zoomAt(camera, 1 / camera.scale, centre), true);
  const reset = () => move(START, true);

  // Ctrl+scroll (a pinch on a trackpad arrives the same way) zooms at the pointer. Plain
  // scrolling is left to the page. Listened to directly, as React's wheel events cannot be
  // stopped from zooming the whole page.
  const latest = useRef({ camera, content, view });
  latest.current = { camera, content, view };
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const now = latest.current;
      setGlide(false);
      setCameraState(clampCamera(zoomAt(now.camera, wheelFactor(event.deltaY, event.deltaMode), { x: event.clientX - box.left, y: event.clientY - box.top }), now.content, now.view));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  // R with the pointer over the web, wherever focus is, unless the person is typing or a
  // dialog is open. Heard on the document, before the window's shortcuts, which leave a key
  // that has been handled alone. With focus on the canvas, its own keys handle R first.
  const hovered = useRef(false);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!hovered.current || event.defaultPrevented || !isReset(event)) return;
      if (isTyping(event.target) || document.querySelector('dialog[open]') !== null) return;
      event.preventDefault();
      const now = latest.current;
      setGlide(true);
      setCameraState(clampCamera(START, now.content, now.view));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const canvasHeight = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, layout.height));

  const chosen = chosenId ? (byId.get(chosenId) ?? null) : null;
  const linksTo = new Set(chosen ? (out.get(chosen.id) ?? []) : []);
  const linkedFrom = new Set(chosen ? ordered.filter((d) => d.id !== chosen.id && out.get(d.id)?.includes(chosen.id)).map((d) => d.id) : []);
  const state = (id: string) => (!chosen ? undefined : id === chosen.id || linksTo.has(id) ? 'lit' : linkedFrom.has(id) ? 'from' : 'dim');

  // Every path runs from the file that links to the file linked to, so the dots' flow along
  // it shows the link's direction. A chosen file's lines are drawn last, over the rest.
  const lineState = (from: string, to: string) => (!chosen ? undefined : from === chosen.id ? 'lit' : to === chosen.id ? 'from' : 'dim');
  const lines = layout.links
    .map((link) => ({ key: `${link.from}>${link.to}`, d: link.d, runs: link.runs, state: lineState(link.from, link.to) }))
    .sort((a, b) => Number(a.state !== undefined && a.state !== 'dim') - Number(b.state !== undefined && b.state !== 'dim'));
  const repositories = [...new Set(ordered.map((d) => d.repositoryName))];
  const notShown = chosen ? relationsOf(chosen, documents).notShown.length : 0;

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, from: camera, moved: false };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const element = canvas.current;
    if (!d || !element) return;
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved && typeof element.setPointerCapture === 'function') element.setPointerCapture(event.pointerId);
    d.moved = true;
    move({ ...d.from, x: d.from.x + dx, y: d.from.y + dy }, false);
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

  /** Keys on the canvas or a file in it: arrows pan, + and − zoom, 0 is 100%, F fits. */
  function onCanvasKeyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? PAN_STEP * 3 : PAN_STEP;
    const pans: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const pan = pans[event.key];
    if (pan) move({ ...camera, x: camera.x + pan[0], y: camera.y + pan[1] }, true);
    else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
    else if (event.key === '-' || event.key === '_') zoomBy(1 / ZOOM_STEP);
    else if (event.key === '0') actual();
    else if (event.key === 'f' || event.key === 'F') fit();
    else if (isReset(event)) reset();
    else return;
    event.preventDefault();
  }

  return (
    <div className="doc-web-wrap" onKeyDown={onKeyDown}>
      <div className="doc-web-frame" onPointerEnter={() => (hovered.current = true)} onPointerLeave={() => (hovered.current = false)}>
        <div
          ref={canvas}
          className="doc-web"
          role="group"
          aria-label="Files and their links. Arrow keys pan, plus and minus zoom, 0 returns to 100%, F fits them all, R resets the view."
          tabIndex={0}
          data-choosing={chosen ? 'true' : undefined}
          data-glide={glide ? 'true' : undefined}
          style={{
            height: canvasHeight,
            backgroundSize: `${GRID * camera.scale}px ${GRID * camera.scale}px`,
            backgroundPosition: `${camera.x}px ${camera.y}px`,
          }}
          onKeyDown={onCanvasKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={(event) => {
            if ((event.target === event.currentTarget || event.target === world.current) && !dragged()) setChosenId(null);
          }}
        >
          <div ref={world} className="doc-web-world" style={{ width: layout.width, height: layout.height, transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }}>
            <svg className="doc-web-lines" width={layout.width} height={layout.height} aria-hidden="true">
              {lines.map((line) => (
                <path key={line.key} className="doc-web-line" data-state={line.state} data-runs={line.runs} d={line.d} />
              ))}
            </svg>
            {layout.labels.map((p) => {
              const document = byId.get(p.id)!;
              const count = out.get(p.id)?.length ?? 0;
              const Icon = document.kind === 'agents_md' ? ScrollText : FileText;
              return (
                <button
                  key={p.id}
                  data-id={p.id}
                  type="button"
                  className="doc-web-node"
                  data-kind={document.kind}
                  data-root={p.layer === 0 ? 'true' : undefined}
                  data-state={state(p.id)}
                  data-missing={document.isMissing ? 'true' : undefined}
                  aria-label={document.path}
                  aria-pressed={p.id === chosenId}
                  title={document.outline?.title ? `${document.path}: ${document.outline.title}` : document.path}
                  style={{ left: p.x, top: p.y }}
                  onClick={() => choose(document)}
                  onFocus={() => {
                    if (!drag.current) move(revealRect(camera, { x: p.x, y: p.y - LABEL_HEIGHT / 2, width: p.width, height: LABEL_HEIGHT }, view), true);
                  }}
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
        <span className="doc-web-hint">
          {HINTS.map((hint, i) => (
            <Fragment key={hint}>
              <span className="doc-web-hint-part">{i < HINTS.length - 1 ? `${hint} ·` : hint}</span>{' '}
            </Fragment>
          ))}
        </span>
        <span className="doc-web-where mono">{repositories.join(' · ')}</span>
        <div className="doc-web-zoom" role="toolbar" aria-label="Zoom">
          <button className="doc-web-zoom-button" type="button" aria-label="Zoom out" title="Zoom out (−)" disabled={camera.scale <= MIN_SCALE + 1e-6} onClick={() => zoomBy(1 / ZOOM_STEP)}>
            <Minus size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button className="doc-web-zoom-level" type="button" aria-label={`Zoom ${Math.round(camera.scale * 100)}%. Return to 100%`} title="Return to 100% (0)" onClick={actual}>
            {Math.round(camera.scale * 100)}%
          </button>
          <button className="doc-web-zoom-button" type="button" aria-label="Zoom in" title="Zoom in (+)" disabled={camera.scale >= MAX_SCALE - 1e-6} onClick={() => zoomBy(ZOOM_STEP)}>
            <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button className="doc-web-zoom-button" type="button" aria-label="Fit to view" title="Fit to view (F)" onClick={fit}>
            <Maximize size={13} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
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
            'Links run left to right, out of the file that links; a link back to an earlier file runs right to left. The number on a file is how many files it links to.'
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

/** R, alone: a key that resets the view. */
function isReset(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) {
  return (event.key === 'r' || event.key === 'R') && !event.ctrlKey && !event.metaKey && !event.altKey;
}
