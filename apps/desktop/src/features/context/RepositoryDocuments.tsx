// The Markdown files in a project's linked repositories, exactly as they are on disk.
//
// Nothing here is a copy: opening a file reads it from disk, and saving writes the file
// itself. A save names the version it was based on, so if an agent or an editor changed
// the file meanwhile, nothing is overwritten: the person sees what changed and decides.

import { FileText, Folder, LayoutGrid, Network } from 'lucide-react';
import { useState } from 'react';
import { useAct, useLoad } from '../../app/client';
import type { ContextDocument, Id } from '../../domain/types';
import { Dialog, ErrorNote, Loading, Section } from '../../ui/components';
import { plural, timeAgo } from '../../ui/format';
import { REPOSITORY_ICON } from '../../ui/icons';
import { Segmented } from '../../ui/Segmented';
import { DiffView } from './ContextPanel';
import { DocumentWeb } from './DocumentWeb';
import { fileName, folderOf, foldersOf, linkSummary, rank, relationsOf, tieLabel, tieTo, type Relations, type Tie } from './documentRelations';

/** Lines as an editor counts them: a final line break does not start another line. */
export function lineCount(text: string): number {
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

function DocumentDialog({ document, relations, onOpen, onClose }: { document: ContextDocument; relations: Relations; onOpen: (document: ContextDocument) => void; onClose: () => void }) {
  const loaded = useLoad(['context-document', document.id], (c) => c.readContextDocument(document.id));
  const act = useAct();
  const showing = useAct();
  const [editing, setEditing] = useState<{ base: string; hash: string; text: string } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = editing !== null && editing.text !== editing.base;

  function close() {
    if (dirty) setConfirmDiscard(true);
    else onClose();
  }

  async function save() {
    if (!editing) return;
    setConflict(false);
    const ok = await act.run((c) => c.saveContextDocument(document.id, editing.text, editing.hash));
    if (ok) setEditing(null);
  }

  async function loadCurrent() {
    // The edit stays; only what it is compared with and saved over moves to what is on disk now.
    const fresh = await loaded.refetch();
    if (fresh.data && editing) {
      setEditing({ ...editing, base: fresh.data.content, hash: fresh.data.hash });
      setConflict(true);
      act.clearError();
    }
  }

  const data = loaded.data;
  const isConflict = act.error?.code === 'conflict';

  return (
    <Dialog title={<span className="mono">{document.path}</span>} onClose={close} wide>
      <div className="dialog-body stack">
        {document.outline?.title ? <div className="doc-dialog-title">{document.outline.title}</div> : null}
        <div className="row-sub wrap">
          {document.repositoryName} · {data ? `${plural(lineCount(data.content), 'line')} · ${data.lineEndings === 'crlf' ? 'Windows (CRLF)' : 'LF'} line endings` : 'reading…'}
          {data?.document.modifiedAt ? ` · changed on disk ${timeAgo(data.document.modifiedAt)}` : ''}
        </div>
        {loaded.isPending ? <Loading what="the file" /> : null}
        <ErrorNote error={loaded.error} />

        {data && !editing ? (
          <pre className="document-text" tabIndex={0} aria-label={`Contents of ${document.path}`}>
            {data.content}
          </pre>
        ) : null}

        {editing ? (
          <>
            {conflict ? (
              <div className="note note-attention" role="alert">
                {document.path} was changed on disk while you were editing it, by an agent, an editor or another window. Your text is still here. Below is what saving it now would change
                compared with the file as it is now; check that nothing you want to keep is removed.
              </div>
            ) : null}
            <textarea
              className="textarea textarea-code document-editor"
              aria-label={`Edit ${document.path}`}
              value={editing.text}
              onChange={(event) => setEditing({ ...editing, text: event.target.value })}
              spellCheck={false}
              autoFocus
            />
            {dirty || conflict ? (
              <details open={conflict}>
                <summary className="link">{conflict ? 'What saving changes in the file as it is now' : 'What saving changes'}</summary>
                <DiffView before={editing.base} after={editing.text} />
              </details>
            ) : null}
          </>
        ) : null}

        <RelatedFiles
          relations={relations}
          locked={editing !== null}
          busy={showing.busy}
          onOpen={onOpen}
          onShow={(path) => void showing.run((c) => c.addContextDocument(document.repositoryId, path))}
        />
        <ErrorNote error={showing.error} />

        {isConflict ? (
          <div className="note note-attention" role="alert">
            {act.error?.message} Your text is kept here. Load the current file to see what changed, then decide.
            <div className="inline-form">
              <button className="button button-small" type="button" onClick={() => void loadCurrent()}>
                Compare with the current file
              </button>
            </div>
          </div>
        ) : (
          <ErrorNote error={act.error} />
        )}

        {confirmDiscard ? (
          <div className="note note-attention" role="alert">
            Your changes to {document.path} are not saved.
            <div className="inline-form">
              <button className="button button-small button-danger" type="button" onClick={onClose}>
                Discard changes
              </button>
              <button className="button button-small" type="button" onClick={() => setConfirmDiscard(false)}>
                Keep editing
              </button>
            </div>
          </div>
        ) : null}

        <div className="form-actions">
          {editing ? (
            <>
              <button className="button" type="button" onClick={() => (dirty ? setConfirmDiscard(true) : setEditing(null))}>
                Cancel
              </button>
              <button className="button button-primary" type="button" disabled={act.busy || !dirty || isConflict} onClick={() => void save()}>
                {conflict ? 'Save my version to disk' : 'Save to disk'}
              </button>
            </>
          ) : (
            <>
              <button className="button" type="button" onClick={onClose}>
                Close
              </button>
              <button className="button button-primary" type="button" disabled={!data} onClick={() => data && setEditing({ base: data.content, hash: data.hash, text: data.content })}>
                Edit
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function AddDocumentDialog({ projectId, onClose }: { projectId: Id; onClose: () => void }) {
  const candidates = useLoad(['context-document-candidates', projectId], (c) => c.listDocumentCandidates(projectId));
  const act = useAct();
  const [filter, setFilter] = useState('');
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (candidates.data ?? []).filter((c) => words.every((w) => `${c.repositoryName} ${c.path}`.toLowerCase().includes(w)));

  return (
    <Dialog title="Show another file" onClose={onClose}>
      <div className="dialog-body stack">
        <p className="muted">Markdown files in this project's repositories that are not shown yet. Instruction files, README.md and everything in docs/ are already shown.</p>
        <input className="input" placeholder="Filter by name" aria-label="Filter files" value={filter} onChange={(event) => setFilter(event.target.value)} autoFocus />
        {candidates.isPending ? <Loading what="the files" /> : null}
        <ErrorNote error={candidates.error ?? act.error} />
        {candidates.data && shown.length === 0 ? <p className="faint">{candidates.data.length === 0 ? 'Every Markdown file is already shown.' : 'No file matches.'}</p> : null}
        <ul className="rows">
          {shown.map((candidate) => (
            <li className="row" key={`${candidate.repositoryId}:${candidate.path}`}>
              <div className="row-main">
                <div className="row-title mono">{candidate.path}</div>
                <div className="row-sub">{candidate.repositoryName}</div>
              </div>
              <div className="row-meta">
                <button className="button button-small" type="button" disabled={act.busy} onClick={() => void act.run((c) => c.addContextDocument(candidate.repositoryId, candidate.path))}>
                  Show
                </button>
              </div>
            </li>
          ))}
        </ul>
        <div className="form-actions">
          <button className="button" type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function DocumentPage({
  document,
  relations,
  tie,
  traced,
  busy,
  onOpen,
  onTrace,
  onRemove,
}: {
  document: ContextDocument;
  relations: Relations;
  tie: Tie | null;
  traced: ContextDocument | null;
  busy: boolean;
  onOpen: () => void;
  onTrace: (document: ContextDocument | null) => void;
  onRemove: () => void;
}) {
  const outline = document.outline;
  const name = fileName(document.path);
  return (
    <article
      className="doc-page"
      data-kind={document.kind}
      data-tie={tie ?? undefined}
      data-missing={document.isMissing ? 'true' : undefined}
      onMouseEnter={() => onTrace(document)}
      onMouseLeave={() => onTrace(null)}
    >
      <h3 className="doc-page-title">
        <FileText size={15} strokeWidth={1.75} aria-hidden="true" />
        <button
          className="doc-page-open"
          type="button"
          aria-label={document.path}
          title={outline?.title ? `${document.path}: ${outline.title}` : document.path}
          disabled={document.isMissing}
          onClick={onOpen}
          onFocus={() => onTrace(document)}
          onBlur={() => onTrace(null)}
        >
          {name}
        </button>
      </h3>
      {document.kind === 'agents_md' || document.isMissing ? (
        <div className="doc-page-badges">
          {document.kind === 'agents_md' ? <span className="badge badge-accent">Instructions</span> : null}
          {document.isMissing ? <span className="badge badge-attention">Missing</span> : null}
        </div>
      ) : null}
      {document.isMissing ? (
        <p className="doc-page-summary">Not in the repository any more.</p>
      ) : outline?.summary ? (
        <p className="doc-page-summary">{outline.summary}</p>
      ) : null}
      <div className="doc-page-foot">
        {tie && tie !== 'self' && traced ? <span className="doc-page-tie">{tieLabel(tie, traced)}</span> : <span>{linkSummary(relations)}</span>}
        <span className="spacer" />
        {document.automatic ? null : (
          <button className="button button-quiet button-small doc-page-action" type="button" disabled={busy} onClick={onRemove}>
            Stop showing
          </button>
        )}
      </div>
    </article>
  );
}

function RelatedFiles({ relations, locked, busy, onOpen, onShow }: { relations: Relations; locked: boolean; busy: boolean; onOpen: (document: ContextDocument) => void; onShow: (path: string) => void }) {
  const chip = (document: ContextDocument) => (
    <button className="doc-chip" type="button" key={document.id} disabled={locked} onClick={() => onOpen(document)} title={locked ? 'Save or cancel your edit first' : `Open ${document.path}`}>
      <FileText size={13} strokeWidth={1.75} aria-hidden="true" />
      <span className="mono">{document.path}</span>
    </button>
  );
  if (relations.to.length + relations.notShown.length + relations.from.length === 0) return <p className="faint">It does not link to the other files here, and none of them links to it.</p>;
  return (
    <div className="doc-related">
      <div>
        <div className="subhead">Links to</div>
        <div className="doc-chips">
          {relations.to.map(chip)}
          {relations.notShown.map((path) => (
            <span className="doc-chip doc-chip-quiet" key={path}>
              <span className="mono">{path}</span>
              <button className="doc-chip-show" type="button" disabled={busy} onClick={() => onShow(path)}>
                Show here
              </button>
            </span>
          ))}
          {relations.to.length + relations.notShown.length === 0 ? <span className="faint">No other file</span> : null}
        </div>
      </div>
      <div>
        <div className="subhead">Linked from</div>
        <div className="doc-chips">{relations.from.length ? relations.from.map(chip) : <span className="faint">No other file here</span>}</div>
      </div>
    </div>
  );
}

const VIEWS = [
  { value: 'web' as const, label: 'Web', icon: Network, title: 'The files and the links between them' },
  { value: 'pages' as const, label: 'Pages', icon: LayoutGrid, title: 'Each file as a page, by folder' },
];

export function RepositoryDocuments({ projectId }: { projectId: Id }) {
  const listed = useLoad(['context-documents', projectId], (c) => c.listContextDocuments(projectId));
  const act = useAct();
  const [openId, setOpenId] = useState<Id | null>(null);
  const [adding, setAdding] = useState(false);
  const [traced, setTraced] = useState<ContextDocument | null>(null);
  const [view, setView] = useState<'web' | 'pages'>('web');

  const documents = listed.data?.documents ?? [];
  const repositories = [...new Map(documents.map((d) => [d.repositoryId, d.repositoryName])).entries()];
  const open = documents.find((d) => d.id === openId) ?? null;

  return (
    <Section
      title="Files in the repositories"
      note="The files themselves, read from disk when you open them. Saving writes the file on disk; nothing is committed."
      actions={
        <>
          {documents.length ? <Segmented label="Show the files as" value={view} options={VIEWS} onChange={setView} /> : null}
          <button className="button button-small" type="button" onClick={() => setAdding(true)}>
            Show another file
          </button>
        </>
      }
    >
      {listed.isPending ? <Loading what="the repository files" /> : null}
      <ErrorNote error={listed.error ?? act.error} />
      {(listed.data?.unreadable ?? []).map((problem) => (
        <div className="note note-attention" key={problem.repositoryId}>
          Could not read {problem.repositoryName}: {problem.reason}
        </div>
      ))}
      {listed.data && documents.length === 0 && listed.data.unreadable.length === 0 ? (
        <p className="faint">No Markdown files found. Link a repository with a folder on this computer in the Repositories tab to see its AGENTS.md, CLAUDE.md, README.md and docs here.</p>
      ) : null}
      {documents.length && view === 'web' ? <DocumentWeb documents={documents} onOpen={(d) => setOpenId(d.id)} /> : null}
      {documents.length && view === 'pages' ? <p className="doc-hint">Point at a page, or move to it with Tab, to see which files it links to and which files link to it.</p> : null}
      {view === 'pages' ? (
      <div className="doc-shelves" data-tracing={traced ? 'true' : undefined}>
        {repositories.flatMap(([repositoryId, repositoryName]) => {
          const inRepository = documents.filter((d) => d.repositoryId === repositoryId);
          const folders = foldersOf(inRepository);
          return folders.map((folder) => {
            const pages = inRepository.filter((d) => folderOf(d.path) === folder).sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
            const Icon = folder === '' ? REPOSITORY_ICON : Folder;
            return (
              <section className="doc-shelf" key={`${repositoryId}/${folder}`} aria-label={folder ? `${repositoryName}/${folder}` : repositoryName}>
                <div className="doc-shelf-head">
                  <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span className="mono">
                    <span className={folder ? 'faint' : undefined}>{repositoryName}</span>
                    {folder ? `/${folder}` : null}
                  </span>
                  <span className="faint">{plural(pages.length, 'file')}</span>
                </div>
                <div className="doc-grid">
                  {pages.map((document) => (
                    <DocumentPage
                      key={document.id}
                      document={document}
                      relations={relationsOf(document, documents)}
                      tie={tieTo(traced, document)}
                      traced={traced}
                      busy={act.busy}
                      onOpen={() => setOpenId(document.id)}
                      onTrace={setTraced}
                      onRemove={() => void act.run((c) => c.removeContextDocument(document.id))}
                    />
                  ))}
                </div>
              </section>
            );
          });
        })}
      </div>
      ) : null}
      {open ? <DocumentDialog key={open.id} document={open} relations={relationsOf(open, documents)} onOpen={(d) => setOpenId(d.id)} onClose={() => setOpenId(null)} /> : null}
      {adding ? <AddDocumentDialog projectId={projectId} onClose={() => setAdding(false)} /> : null}
    </Section>
  );
}
