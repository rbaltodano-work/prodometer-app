// Project context: what an agent is told when it starts work.
//
// Three kinds, kept apart: persistent (standing rules), working (current focus) and
// historical (decisions; never edited). An agent cannot change persistent context. It
// proposes a change, and the change is applied only when the human approves it here,
// after seeing exactly what would change.
//
// Above the records are the repository's own Markdown files (RepositoryDocuments): the
// AGENTS.md or CLAUDE.md agents read, README.md and docs/, shown and edited on disk.

import { useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { CONTEXT_CATEGORIES, type ContextCategory, type ContextProposal, type ContextRecord, type Id } from '../../domain/types';
import { Dialog, ErrorNote, Field, Loading, Section, fieldError } from '../../ui/components';
import { diffLines, diffSummary } from '../../ui/diff';
import { CONTEXT_CATEGORY_HELP, CONTEXT_CATEGORY_LABEL, timeAgo } from '../../ui/format';
import { Select } from '../../ui/Select';
import { Ticker } from '../../ui/Ticker';
import { CONTEXT_CATEGORY_ICON, enumOptions } from '../../ui/icons';
import { RepositoryDocuments } from './RepositoryDocuments';

export function DiffView({ before, after }: { before: string; after: string }) {
  const diff = diffLines(before, after);
  return (
    <div>
      <pre className="diff" aria-label={`Changes: ${diffSummary(diff)}`}>
        {diff.map((line, index) => (
          <span key={index} className={line.kind === 'same' ? 'diff-line' : `diff-line diff-${line.kind}`}>
            {line.kind === 'same' ? null : <span className="visually-hidden">{line.kind === 'add' ? 'Added: ' : 'Removed: '}</span>}
            {line.text || ' '}
          </span>
        ))}
      </pre>
      <div className="field-hint">{diffSummary(diff)}</div>
    </div>
  );
}

function targetName(proposal: ContextProposal): string {
  return proposal.target.kind === 'document' ? proposal.target.path : proposal.target.title;
}

function ProposalCard({ proposal, canWriteFiles }: { proposal: ContextProposal; canWriteFiles: boolean }) {
  const act = useAct();
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState(proposal.proposedContent);
  const [note, setNote] = useState('');
  const isFile = proposal.target.kind === 'document';
  const blockedByPreview = isFile && !canWriteFiles;
  const mustEdit = proposal.hasConflict;

  return (
    <div className="panel">
      <div className="panel-title">
        {proposal.target.kind === 'new_record' ? 'New record: ' : 'Change to '}
        {isFile ? <span className="mono">{targetName(proposal)}</span> : targetName(proposal)}
      </div>
      <div className="row-sub wrap">
        Proposed by {proposal.proposedBy} · {timeAgo(proposal.createdAt)}
        {proposal.rationale ? ` · “${proposal.rationale}”` : ''}
      </div>

      {proposal.hasConflict ? (
        <div className="note note-attention" role="alert">
          The {isFile ? 'file' : 'record'} changed after this was proposed. Approving as it stands would discard that change, so it is not allowed. Edit the proposed text so it includes what
          should be kept, then approve, or reject the proposal.
        </div>
      ) : null}

      <div className="subhead">What would change{proposal.hasConflict ? ', against the current text' : ''}</div>
      <DiffView before={proposal.currentContent} after={editing ? edited : proposal.proposedContent} />

      {proposal.hasConflict ? (
        <details>
          <summary className="link">What changed meanwhile</summary>
          <DiffView before={proposal.baseContent} after={proposal.currentContent} />
        </details>
      ) : null}

      {editing || mustEdit ? (
        <Field label="Text to apply" hint="This exact text replaces the current text when you approve.">
          <textarea className="textarea textarea-code" value={edited} onChange={(e) => setEdited(e.target.value)} onFocus={() => setEditing(true)} />
        </Field>
      ) : null}

      <Field label="Note (optional)">
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      {blockedByPreview ? <div className="note">Approving a change to a repository file writes that file, which needs the desktop app. You can still reject it here.</div> : null}
      <ErrorNote error={act.error} />

      <div className="inline-form">
        <button
          className="button button-primary"
          type="button"
          disabled={act.busy || blockedByPreview || (mustEdit && !editing)}
          onClick={() => void act.run((c) => c.decideProposal(proposal.id, 'approve', { ...(editing || mustEdit ? { editedContent: edited } : {}), ...(note ? { note } : {}) }))}
        >
          {editing || mustEdit ? 'Approve edited text' : 'Approve'}
        </button>
        {!editing && !mustEdit ? (
          <button className="button" type="button" onClick={() => setEditing(true)}>
            Edit before approving
          </button>
        ) : null}
        <button className="button" type="button" disabled={act.busy} onClick={() => void act.run((c) => c.decideProposal(proposal.id, 'reject', note ? { note } : {}))}>
          Reject
        </button>
      </div>
    </div>
  );
}

function RecordDialog({ projectId, record, category, onClose }: { projectId: Id; record?: ContextRecord; category?: ContextCategory; onClose: () => void }) {
  const act = useAct();
  const [kind, setKind] = useState<ContextCategory>(record?.category ?? category ?? 'persistent');
  const [title, setTitle] = useState(record?.title ?? '');
  const [body, setBody] = useState(record?.body ?? '');

  function submit(event: FormEvent) {
    event.preventDefault();
    void act.run((c) => (record ? c.updateContextRecord(record.id, { title, body }, record.version) : c.createContextRecord({ projectId, category: kind, title, body })), onClose);
  }

  return (
    <Dialog title={record ? `Edit “${record.title}”` : 'New context record'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        {record ? null : (
          <Field label="Kind" hint={CONTEXT_CATEGORY_HELP[kind]}>
            <Select value={kind} options={enumOptions(CONTEXT_CATEGORIES, CONTEXT_CATEGORY_LABEL, CONTEXT_CATEGORY_ICON)} onChange={setKind} />
          </Field>
        )}
        <Field label="Title" error={fieldError(act.error, 'title')}>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required />
        </Field>
        <Field label="Text" error={fieldError(act.error, 'body')}>
          <textarea className="textarea textarea-code" value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        {act.error?.code === 'conflict' ? (
          <div className="note note-attention" role="alert">
            This record changed while you were editing it. Close this, look at the current text, and make your edit again. Nothing was overwritten.
          </div>
        ) : (
          <ErrorNote error={act.error} fields={['title', 'body']} />
        )}
        <div className="form-actions">
          <button className="button" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={act.busy}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const DECIDED_LABEL: Record<ContextProposal['status'], string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', conflicted: 'Conflicted', withdrawn: 'Withdrawn' };

export function ContextPanel({ projectId }: { projectId: Id }) {
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const records = useLoad(['context', projectId], (c) => c.listContextRecords(projectId));
  const proposals = useLoad(['proposals', projectId], (c) => c.listProposals({ projectId }));
  const [dialog, setDialog] = useState<{ record?: ContextRecord; category?: ContextCategory } | null>(null);
  const [deleting, setDeleting] = useState<Id | null>(null);
  const remove = useAct();

  if (records.isPending || proposals.isPending) return <Loading what="context" />;
  const pending = (proposals.data ?? []).filter((p) => p.status === 'pending');
  const decided = (proposals.data ?? []).filter((p) => p.status !== 'pending');

  return (
    <div className="stack">
      <ErrorNote error={records.error ?? proposals.error} />

      {pending.length > 0 ? (
        <Section title={<>Waiting for your approval (<Ticker value={pending.length} />)</>} note="Nothing an agent proposes is applied until you approve it.">
          <div className="stack">
            {pending.map((proposal) => (
              // Applying an agent's proposed change to a file is not built yet, even where
              // files can be read and edited by hand.
              <ProposalCard key={proposal.id} proposal={proposal} canWriteFiles={false} />
            ))}
          </div>
        </Section>
      ) : null}

      {capabilities.data?.repositoryFiles ? <RepositoryDocuments projectId={projectId} /> : null}

      {capabilities.data && !capabilities.data.repositoryFiles ? (
        <div className="note">
          Instruction files kept in a repository, such as AGENTS.md, are read from disk by the desktop app and are never copied into Prodometer for editing. The browser preview cannot read them,
          so only the records below are shown.
        </div>
      ) : null}

      {CONTEXT_CATEGORIES.map((category) => {
        const items = (records.data ?? []).filter((r) => r.category === category);
        return (
          <Section
            key={category}
            title={CONTEXT_CATEGORY_LABEL[category]}
            note={CONTEXT_CATEGORY_HELP[category]}
            actions={
              <button className="button button-small" type="button" onClick={() => setDialog({ category })}>
                Add
              </button>
            }
          >
            {items.length === 0 ? <p className="faint">None.</p> : null}
            <div className="stack">
              {items.map((record) => (
                <div key={record.id}>
                  <div className="inline-form">
                    <strong className="grow">{record.title}</strong>
                    <span className="faint">
                      version {record.version} · changed {timeAgo(record.updatedAt)}
                    </span>
                    {category === 'historical' ? null : (
                      <>
                        <button className="button button-quiet button-small" type="button" onClick={() => setDialog({ record })}>
                          Edit
                        </button>
                        {deleting === record.id ? (
                          <>
                            <button className="button button-danger button-small" type="button" disabled={remove.busy} onClick={() => void remove.run((c) => c.deleteContextRecord(record.id), () => setDeleting(null))}>
                              Remove for good
                            </button>
                            <button className="button button-small" type="button" onClick={() => setDeleting(null)}>
                              Keep
                            </button>
                          </>
                        ) : (
                          <button className="button button-quiet button-small" type="button" onClick={() => setDeleting(record.id)}>
                            Remove
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  {deleting === record.id ? <ErrorNote error={remove.error} /> : null}
                  <p className="prose muted">{record.body}</p>
                </div>
              ))}
            </div>
          </Section>
        );
      })}

      {decided.length > 0 ? (
        <Section title="Earlier proposals" flush>
          <ul className="rows">
            {decided.map((proposal) => (
              <li className="row" key={proposal.id}>
                <div className="row-main">
                  <div className="row-title">{targetName(proposal)}</div>
                  <div className="row-sub wrap">
                    Proposed by {proposal.proposedBy}
                    {proposal.decidedAt ? ` · decided ${timeAgo(proposal.decidedAt)}` : ''}
                    {proposal.decisionNote ? ` · “${proposal.decisionNote}”` : ''}
                  </div>
                </div>
                <div className="row-meta">
                  <span className={proposal.status === 'approved' ? 'badge badge-ok' : 'badge badge-plain'}>{DECIDED_LABEL[proposal.status]}</span>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {dialog ? <RecordDialog projectId={projectId} {...dialog} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
