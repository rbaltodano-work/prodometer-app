import { useMemo, useState, type FormEvent } from 'react';
import { useAct, useLoad } from '../../app/client';
import { navigate } from '../../app/router';
import { DISPLAY_NAME_MAX, useDisplayName } from '../../app/displayName';
import { useTheme } from '../../app/theme';
import { DEFAULT_TIME_ZONE, timeZoneOptions, useTimeZone } from '../../app/timeZone';
import type { AgentCredential, Id, Workspace } from '../../domain/types';
import { ErrorNote, Field, Section, fieldError } from '../../ui/components';
import { formatDateTime, timeAgo } from '../../ui/format';
import { Select } from '../../ui/Select';
import { ACCESS_ICON } from '../../ui/icons';
import { ThemeSwitch } from '../../ui/ThemeSwitch';
import { ShortcutList } from '../search/Shortcuts';

export function SettingsPage() {
  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Settings</h1>
      </header>
      <div className="page-body">
        <div className="stack" style={{ maxWidth: 820 }}>
          <Workspaces />
          <Appearance />
          <TimeZone />
          <Section title="Keyboard shortcuts">
            <ShortcutList />
          </Section>
          <AgentAccess />
          <About />
        </div>
      </div>
    </>
  );
}

function Workspaces() {
  const act = useAct();
  const workspaces = useLoad(['workspaces'], (c) => c.listWorkspaces());
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<Workspace | null>(null);
  const [newName, setNewName] = useState('');
  const activeId = workspaces.data?.activeId;

  function create(event: FormEvent) {
    event.preventDefault();
    void act.run((c) => c.createWorkspace(name), () => setName(''));
  }

  return (
    <Section title="Workspaces" flush note="Each workspace is stored separately. Nothing is shared between them: not projects, not tasks, not agent credentials.">
      <ul className="rows">
        {(workspaces.data?.workspaces ?? []).map((workspace) => (
          <li className="row" key={workspace.id}>
            <div className="row-main">
              {renaming?.id === workspace.id ? (
                <form
                  className="inline-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void act.run((c) => c.renameWorkspace(workspace.id, newName), () => setRenaming(null));
                  }}
                >
                  <input className="input" aria-label="Workspace name" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
                  <button className="button button-small" type="submit">
                    Save
                  </button>
                  <button className="button button-quiet button-small" type="button" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <div className="row-title">{workspace.name}</div>
                  <div className="row-sub">
                    Created {formatDateTime(workspace.createdAt)}
                    {workspace.archivedAt ? ` · archived ${timeAgo(workspace.archivedAt)}` : ''}
                  </div>
                </>
              )}
            </div>
            <div className="row-meta">
              {workspace.id === activeId ? <span className="badge badge-accent">Open now</span> : null}
              {workspace.archivedAt ? <span className="badge badge-plain">Archived</span> : null}
              {workspace.id !== activeId && !workspace.archivedAt ? (
                <button className="button button-small" type="button" onClick={() => void act.run((c) => c.switchWorkspace(workspace.id), () => navigate('/'))}>
                  Open
                </button>
              ) : null}
              {renaming?.id === workspace.id ? null : (
                <button
                  className="button button-quiet button-small"
                  type="button"
                  onClick={() => {
                    setRenaming(workspace);
                    setNewName(workspace.name);
                  }}
                >
                  Rename
                </button>
              )}
              {workspace.archivedAt ? (
                <button className="button button-quiet button-small" type="button" onClick={() => void act.run((c) => c.restoreWorkspace(workspace.id))}>
                  Restore
                </button>
              ) : workspace.id !== activeId ? (
                <button className="button button-quiet button-small" type="button" title="Hides the workspace and keeps everything in it." onClick={() => void act.run((c) => c.archiveWorkspace(workspace.id))}>
                  Archive
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <form className="inline-form" style={{ padding: 'var(--space-2)' }} onSubmit={create}>
        <input className="input" aria-label="New workspace name" placeholder="New workspace, such as Work or Personal" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="button" type="submit" disabled={!name.trim() || act.busy}>
          Create workspace
        </button>
      </form>
      <div style={{ padding: '0 var(--space-2)' }}>
        <ErrorNote error={act.error} />
      </div>
    </Section>
  );
}

function Appearance() {
  const [theme, setTheme] = useTheme();
  const [name, saveName] = useDisplayName();
  // The field keeps exactly what is typed, spaces included; what is saved is cleaned.
  const [draft, setDraft] = useState(name);
  return (
    <Section title="Appearance">
      <div className="form">
        <Field label="Your name" hint="The Overview greets you by it. Kept in this window only; agents never see it.">
          <input
            className="input"
            value={draft}
            maxLength={DISPLAY_NAME_MAX}
            autoComplete="given-name"
            onChange={(e) => {
              setDraft(e.target.value);
              saveName(e.target.value);
            }}
          />
        </Field>
        {/* Not a Field: a <label> around a group of buttons would press the first one when clicked. */}
        <div className="field">
          <span className="field-label" aria-hidden="true">
            Theme
          </span>
          <div>
            <ThemeSwitch value={theme} onChange={setTheme} />
          </div>
        </div>
      </div>
    </Section>
  );
}

function TimeZone() {
  const [zone, setZone] = useTimeZone();
  const options = useMemo(() => timeZoneOptions(Date.now()), []);
  return (
    <Section title="Time zone">
      <div className="form">
        <Field
          label="Time zone for reports"
          hint={`Where each day starts and ends in a progress report: from 12:00 AM to midnight. ${zone === DEFAULT_TIME_ZONE ? 'Eastern Time is the default; it moves between EST and EDT with daylight saving time.' : 'Kept in this window only.'}`}
        >
          <Select value={zone} options={options} onChange={setZone} aria-label="Time zone for reports" />
        </Field>
      </div>
    </Section>
  );
}

function scopeLabel(credential: AgentCredential, names: Map<Id, string>): string {
  if (credential.projectIds === null) return 'every project in this workspace';
  if (credential.projectIds.length === 0) return 'no project';
  return credential.projectIds.map((id) => names.get(id) ?? 'a deleted project').join(', ');
}

function AgentAccess() {
  const act = useAct();
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const credentials = useLoad(['credentials'], (c) => c.listCredentials());
  const projects = useLoad(['projects', 'active'], (c) => c.listProjects());
  const [label, setLabel] = useState('');
  const [access, setAccess] = useState<'read_only' | 'standard'>('standard');
  const [everyProject, setEveryProject] = useState(false);
  const [chosen, setChosen] = useState<Id[]>([]);
  const [issued, setIssued] = useState<{ label: string; token: string } | null>(null);
  const names = new Map((projects.data ?? []).map((p) => [p.project.id, p.project.name]));

  function create(event: FormEvent) {
    event.preventDefault();
    void act.run((c) => c.createCredential({ label, access, projectIds: everyProject ? null : chosen }), (result) => {
      setIssued({ label: result.credential.label, token: result.token });
      setLabel('');
      setChosen([]);
    });
  }

  return (
    <Section
      title="Agent access"
      note="A credential is what lets an agent connect. Prodometer keeps only a fingerprint of the token, so it can be shown once and never again. An agent's own description of itself is not trusted; what it may do comes from the credential."
    >
      <div className="form">
        {capabilities.data && !capabilities.data.mcp ? (
          <div className="note note-attention">
            Agents connect to the desktop app. A credential made in the browser preview cannot be used by anything; this section is here so the steps can be seen.
          </div>
        ) : null}

        {issued ? (
          <div className="panel panel-review" role="status">
            <div className="panel-title">Token for “{issued.label}”</div>
            <p>Copy it now. It is not stored and cannot be shown again.</p>
            <code className="token">{issued.token}</code>
            <div>
              <button className="button button-small" type="button" onClick={() => setIssued(null)}>
                I have copied it
              </button>
            </div>
          </div>
        ) : null}

        {credentials.data?.length === 0 ? <p className="faint">No credentials.</p> : null}
        <ul className="plain-list">
          {(credentials.data ?? []).map((credential) => (
            <li key={credential.id}>
              <span className="grow">
                <strong>{credential.label}</strong> <span className="mono faint">…{credential.tokenHint}</span>
                <div className="row-sub wrap">
                  {credential.access === 'read_only' ? 'Can read' : 'Can read, claim tasks and report'} · {scopeLabel(credential, names)} ·{' '}
                  {credential.lastUsedAt ? `last used ${timeAgo(credential.lastUsedAt)}` : 'never used'}
                </div>
              </span>
              {credential.revokedAt ? (
                <span className="badge badge-plain">Revoked {timeAgo(credential.revokedAt)}</span>
              ) : (
                <button className="button button-small" type="button" onClick={() => void act.run((c) => c.revokeCredential(credential.id))}>
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>

        <form className="form" onSubmit={create}>
          <div className="subhead">New credential</div>
          <div className="form-row">
            <Field label="Label" hint="Which agent or machine it is for." error={fieldError(act.error, 'label')}>
              <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} required />
            </Field>
            <Field label="May">
              <Select<'read_only' | 'standard'>
                value={access}
                options={[
                  { value: 'standard', label: 'Read, claim tasks and report', icon: ACCESS_ICON.standard },
                  { value: 'read_only', label: 'Read only', icon: ACCESS_ICON.read_only },
                ]}
                onChange={setAccess}
              />
            </Field>
          </div>
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <legend className="field-label">Projects it can see</legend>
            <div className="plain-list" style={{ marginTop: 'var(--space-1)' }}>
              <label className="check">
                <input type="checkbox" checked={everyProject} onChange={(e) => setEveryProject(e.target.checked)} />
                Every project in this workspace, including ones created later
              </label>
              {everyProject
                ? null
                : (projects.data ?? []).map(({ project }) => (
                    <label className="check" key={project.id}>
                      <input
                        type="checkbox"
                        checked={chosen.includes(project.id)}
                        onChange={(e) => setChosen(e.target.checked ? [...chosen, project.id] : chosen.filter((id) => id !== project.id))}
                      />
                      {project.name}
                    </label>
                  ))}
            </div>
            {fieldError(act.error, 'projectIds') ? (
              <p className="field-error" role="alert">
                {fieldError(act.error, 'projectIds')}
              </p>
            ) : null}
          </fieldset>
          <ErrorNote error={act.error} fields={['label', 'projectIds']} />
          <div>
            <button className="button" type="submit" disabled={act.busy}>
              Create credential
            </button>
          </div>
        </form>
      </div>
    </Section>
  );
}

function About() {
  const capabilities = useLoad(['capabilities'], (c) => c.capabilities());
  const caps = capabilities.data;
  const row = (label: string, on: boolean | undefined, off: string) => (
    <>
      <dt>{label}</dt>
      <dd>{on ? 'Available' : off}</dd>
    </>
  );
  return (
    <Section title="This build" note="Prodometer sends nothing anywhere. There is no telemetry, and no network connection is made unless you configure one.">
      <dl className="facts">
        <dt>Running as</dt>
        <dd>{caps?.backend === 'desktop' ? 'Desktop app' : 'Browser preview'}</dd>
        <dt>Data</dt>
        <dd>
          {caps?.dataLocation ? (
            <>
              Saved as files in <span className="mono">{caps.dataLocation}</span>, one per workspace, with the previous version of each kept as a .bak file
            </>
          ) : (
            'Kept in this browser’s local storage only: clearing site data removes it. Run the dev server to save it as files'
          )}
        </dd>
        {row('Local Git status', caps?.localGit, 'Needs the dev server (npm run dev) or the desktop app')}
        {row('GitHub', caps?.github, 'Needs the desktop app')}
        {row('Agent connection (MCP)', caps?.mcp, 'Needs the desktop app')}
        {row('Repository instruction files', caps?.repositoryFiles, 'Needs the desktop app')}
      </dl>
    </Section>
  );
}
