// Repository documents in the stand-in: which files are shown, reading and saving them on
// "disk" (memoryDocumentFiles), and refusing to overwrite a change made elsewhere.

import { describe, expect, it } from 'vitest';
import { ProdometerError } from '../client';
import { memoryDocumentFiles } from './documentFiles';
import { MemoryClient, checkDocumentPath, isAutomaticDocument } from './memoryClient';

async function setup(files: Record<string, string> = {}) {
  const disk = memoryDocumentFiles();
  const client = new MemoryClient({ documents: disk });
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  const repository = await client.addRepository(project.id, { name: 'atlas', localPath: 'C:\\work\\atlas' });
  for (const [path, text] of Object.entries(files)) disk.edit(repository.id, path, text);
  return { disk, client, project, repository };
}

const paths = async (client: MemoryClient, projectId: string) => (await client.listContextDocuments(projectId)).documents.map((d) => d.path);

const FILES = {
  'CLAUDE.md': '# Rules\n',
  'README.md': '# Atlas\n',
  'docs/overview.md': 'Overview\n',
  'docs/adr/0001.md': 'ADR\n',
  'pipeline/README.md': 'Pipeline\n',
  'notes/todo.md': 'Todo\n',
};

describe('repository documents', () => {
  it('shows instruction files, README.md and docs/ automatically, instructions first', async () => {
    const { client, project } = await setup(FILES);
    expect(await paths(client, project.id)).toEqual(['CLAUDE.md', 'README.md', 'docs/adr/0001.md', 'docs/overview.md']);
    const [claude] = (await client.listContextDocuments(project.id)).documents;
    expect(claude).toMatchObject({ kind: 'agents_md', automatic: true, repositoryName: 'atlas', isMissing: false });
    expect((await client.capabilities()).repositoryFiles).toBe(true);
  });

  it('offers the other Markdown files to add by hand, and removes only those', async () => {
    const { client, project, repository } = await setup(FILES);
    await client.listContextDocuments(project.id);
    expect((await client.listDocumentCandidates(project.id)).map((c) => c.path)).toEqual(['notes/todo.md', 'pipeline/README.md']);

    const added = await client.addContextDocument(repository.id, 'pipeline/README.md');
    expect(added).toMatchObject({ automatic: false, kind: 'document' });
    expect(await paths(client, project.id)).toContain('pipeline/README.md');
    expect((await client.listDocumentCandidates(project.id)).map((c) => c.path)).toEqual(['notes/todo.md']);
    await expect(client.addContextDocument(repository.id, 'pipeline/README.md')).rejects.toMatchObject({ code: 'conflict' });

    await client.removeContextDocument(added.id);
    expect(await paths(client, project.id)).not.toContain('pipeline/README.md');
    const claude = (await client.listContextDocuments(project.id)).documents[0]!;
    await expect(client.removeContextDocument(claude.id)).rejects.toMatchObject({ code: 'invalid_state' });
  });

  it('reads the file and saves edits to it', async () => {
    const { disk, client, project, repository } = await setup(FILES);
    const claude = (await client.listContextDocuments(project.id)).documents[0]!;
    const opened = await client.readContextDocument(claude.id);
    expect(opened.content).toBe('# Rules\n');

    const saved = await client.saveContextDocument(claude.id, '# Rules\n\nBe careful.\n', opened.hash);
    expect(disk.text(repository.id, 'CLAUDE.md')).toBe('# Rules\n\nBe careful.\n');
    expect(saved.hash).not.toBe(opened.hash);
    const activity = await client.listActivity({ projectId: project.id });
    expect(activity.items.map((e) => e.description)).toContain('Edited CLAUDE.md in atlas and saved it to disk');
  });

  it('refuses to save over a change made outside Prodometer', async () => {
    const { disk, client, project, repository } = await setup(FILES);
    const claude = (await client.listContextDocuments(project.id)).documents[0]!;
    const opened = await client.readContextDocument(claude.id);
    disk.edit(repository.id, 'CLAUDE.md', '# Rules\n\nAn agent wrote this.\n');

    const refused = await client.saveContextDocument(claude.id, '# Mine\n', opened.hash).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ProdometerError);
    expect((refused as ProdometerError).code).toBe('conflict');
    expect(disk.text(repository.id, 'CLAUDE.md')).toBe('# Rules\n\nAn agent wrote this.\n');

    // Saving over it is a decision made against the current version.
    const current = await client.readContextDocument(claude.id);
    await client.saveContextDocument(claude.id, '# Mine\n', current.hash);
    expect(disk.text(repository.id, 'CLAUDE.md')).toBe('# Mine\n');
  });

  it('records a change made outside Prodometer, once, and does not write when nothing changed', async () => {
    const { disk, client, project, repository } = await setup(FILES);
    await client.listContextDocuments(project.id);
    const before = (await client.listActivity({ projectId: project.id })).items.length;
    await client.listContextDocuments(project.id);
    expect((await client.listActivity({ projectId: project.id })).items.length).toBe(before);

    disk.edit(repository.id, 'docs/overview.md', 'Overview, revised by an agent\n');
    await client.listContextDocuments(project.id);
    await client.listContextDocuments(project.id);
    const changes = (await client.listActivity({ projectId: project.id })).items.filter((e) => e.eventType === 'context.document_changed');
    expect(changes.map((e) => e.description)).toEqual(['docs/overview.md in atlas was changed outside Prodometer']);
  });

  it('drops an automatic document that is deleted, and marks an added one missing', async () => {
    const { disk, client, project, repository } = await setup(FILES);
    await client.listContextDocuments(project.id);
    await client.addContextDocument(repository.id, 'notes/todo.md');
    disk.edit(repository.id, 'docs/overview.md', null);
    disk.edit(repository.id, 'notes/todo.md', null);

    const { documents } = await client.listContextDocuments(project.id);
    expect(documents.map((d) => d.path)).not.toContain('docs/overview.md');
    expect(documents.find((d) => d.path === 'notes/todo.md')?.isMissing).toBe(true);
  });

  it('reports a repository it cannot read and still shows the others', async () => {
    const { client, project } = await setup(FILES);
    await client.addRepository(project.id, { name: 'gone', localPath: 'D:\\gone' });
    const listed = await client.listContextDocuments(project.id);
    expect(listed.unreadable.map((u) => u.repositoryName)).toEqual(['gone']);
    expect(listed.documents.length).toBe(4);
  });

  it('forgets documents with their repository, and leaves the files alone', async () => {
    const { disk, client, project, repository } = await setup(FILES);
    await client.listContextDocuments(project.id);
    await client.removeRepository(repository.id);
    expect((await client.listContextDocuments(project.id)).documents).toEqual([]);
    expect(disk.text(repository.id, 'CLAUDE.md')).toBe('# Rules\n');
  });

  it('says files cannot be reached when there is no dev server', async () => {
    const client = new MemoryClient();
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    expect((await client.capabilities()).repositoryFiles).toBe(false);
    expect((await client.listContextDocuments(project.id)).documents).toEqual([]);
    await expect(client.listDocumentCandidates(project.id)).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('document paths', () => {
  it('accepts repository-relative Markdown paths only', () => {
    expect(checkDocumentPath('docs\\plan.md')).toBe('docs/plan.md');
    for (const bad of ['', '/etc/x.md', 'C:/x.md', '../x.md', 'docs/../x.md', 'docs//x.md', 'notes.txt']) {
      expect(() => checkDocumentPath(bad), bad).toThrow(ProdometerError);
    }
  });

  it('shows instruction files and README.md only at the root', () => {
    expect(isAutomaticDocument('AGENTS.md')).toBe(true);
    expect(isAutomaticDocument('docs/a/b.md')).toBe(true);
    expect(isAutomaticDocument('pipeline/README.md')).toBe(false);
    expect(isAutomaticDocument('sub/CLAUDE.md')).toBe(false);
  });
});

describe('removing records', () => {
  it('removes persistent and working records but never historical ones', async () => {
    const client = new MemoryClient();
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    const working = await client.createContextRecord({ projectId: project.id, category: 'working', title: 'Focus', body: 'Parcels.' });
    const history = await client.createContextRecord({ projectId: project.id, category: 'historical', title: 'Decision', body: 'Chose Postgres.' });
    await client.deleteContextRecord(working.id);
    await expect(client.deleteContextRecord(history.id)).rejects.toMatchObject({ code: 'invalid_state' });
    expect((await client.listContextRecords(project.id)).map((r) => r.title)).toEqual(['Decision']);
  });

  it('withdraws a pending proposal to change a removed record', async () => {
    const client = new MemoryClient();
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    const record = await client.createContextRecord({ projectId: project.id, category: 'persistent', title: 'Conventions', body: 'Tabs.' });
    const session = client.dev.registerSession({ projectId: project.id, agentName: 'agent' });
    client.dev.propose({ projectId: project.id, sessionId: session, target: { kind: 'record', recordId: record.id, title: record.title }, proposedContent: 'Spaces.' });
    await client.deleteContextRecord(record.id);
    expect((await client.listProposals({ projectId: project.id })).map((p) => p.status)).toEqual(['withdrawn']);
  });
});
