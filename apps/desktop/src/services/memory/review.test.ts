// The stand-in's review of a task's changes. The same cases as the core's
// crates/prodometer-core/src/service/tests_review.rs, with a stand-in Git reader.

import { describe, expect, it } from 'vitest';
import type { DiffRequest, RepositoryDiffFile } from '../../domain/types';
import { folderDiff, type DiffReader } from './diffReader';
import { MemoryClient } from './memoryClient';

const SHA = 'abcdef1234';

const file = (path: string): RepositoryDiffFile => ({
  path, oldPath: null, change: 'modified', binary: false, insertions: 1, deletions: 0, truncated: false,
  hunks: [{ header: '@@ -1 +1,2 @@', lines: [{ kind: 'added', text: 'fn area() {}', oldLine: null, newLine: 2 }] }],
});

/** A reader whose one repository has commit SHA, changing two files. */
function reader(asked: DiffRequest[] = []): DiffReader {
  return {
    diff: async (_ws, _repo, request) => {
      asked.push(request ?? { source: 'upstream' });
      if (request?.source === 'commit' && SHA.startsWith(request.commit ?? '-')) {
        return folderDiff({
          source: 'commit', state: 'ok', checkedAt: 1, base: 'abc0000',
          files: [file('src/map/parcel.rs'), file('README.md')],
          commit: { hash: `${SHA}${'0'.repeat(30)}`, shortHash: SHA.slice(0, 7), parents: [], subject: 'Add area', body: '', author: 'A', committedAt: 1, filesChanged: 2, insertions: 2, deletions: 0 },
        });
      }
      return folderDiff({ source: 'commit', state: 'no_commit', checkedAt: 1, message: 'No such commit.' });
    },
  };
}

async function setup(asked?: DiffRequest[]) {
  let t = 1000;
  const client = new MemoryClient({ diffs: reader(asked), now: () => (t += 1) });
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  const repository = await client.addRepository(project.id, { name: 'atlas', localPath: '/work/atlas' });
  const task = await client.createTask({ projectId: project.id, title: 'Areas', status: 'todo' });
  const session = client.dev.registerSession({ projectId: project.id, agentName: 'Agent', repositoryId: repository.id, scopes: ['src/map'] });
  expect(client.dev.claimTask(task.id, session)).toBe(true);
  return { client, project, repository, task, session };
}

describe('taskChanges', () => {
  it('shows the diff of each linked commit, with scope and focus', async () => {
    const asked: DiffRequest[] = [];
    const { client, repository, task, session } = await setup(asked);
    await client.linkCommit(task.id, SHA);
    await client.linkCommit(task.id, '1234567');
    expect(() => client.dev.submitForReview(task.id, session, 'Done', [{ path: '../x', note: '' }])).toThrow(/not a path/);
    client.dev.submitForReview(task.id, session, 'Done', [{ path: 'src/map', note: 'The area formula' }, { path: './src/map/', note: 'duplicate' }]);

    const changes = await client.taskChanges(task.id, { ignoreWhitespace: true });
    expect(asked[0]).toEqual({ source: 'commit', commit: SHA, ignoreWhitespace: true });
    expect(changes.focus).toEqual([{ path: 'src/map', note: 'The area formula' }]);
    expect(changes.declaredScope).toEqual(['src/map']);
    expect(changes.outsideScope).toEqual(['README.md']);
    expect(changes.commits.map((c) => c.state)).toEqual(['ok', 'not_found']);
    const [found] = changes.commits;
    expect(found).toMatchObject({ repositoryId: repository.id, repositoryName: 'atlas', commit: expect.objectContaining({ subject: 'Add area' }) });
    expect(found!.files.find((f) => f.path === 'src/map/parcel.rs')).toMatchObject({ focusNote: 'The area formula', outsideScope: false, viewed: false });
    expect(found!.files.find((f) => f.path === 'README.md')).toMatchObject({ focusNote: null, outsideScope: true });
  });

  it('keeps line comments and looked-at files, and lets line comments stand for the reason', async () => {
    const { client, repository, task, session } = await setup();
    await client.linkCommit(task.id, SHA);
    client.dev.submitForReview(task.id, session, 'Done');
    const anchor = { repositoryId: repository.id, commitSha: SHA, path: 'src/map/parcel.rs', side: 'new' as const, lineStart: 2, lineEnd: 2 };

    await expect(client.addLineComment(task.id, { ...anchor, commitSha: '1234567' }, 'x')).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(client.addLineComment(task.id, { ...anchor, lineStart: 3 }, 'x')).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(client.addLineComment(task.id, anchor, ' ')).rejects.toMatchObject({ code: 'invalid_input' });
    await client.addLineComment(task.id, anchor, 'Round the area');
    expect((await client.getTask(task.id)).comments.at(-1)?.anchor).toEqual(anchor);

    const back = await client.decideReview(task.id, 'request_changes');
    expect(back).toMatchObject({ status: 'in_progress', reviewState: 'changes_requested', reviewNote: null });

    await expect(client.setFileViewed(task.id, '1234567', 'README.md', true)).rejects.toMatchObject({ code: 'invalid_input' });
    await client.setFileViewed(task.id, SHA, 'README.md', true);
    await client.setFileViewed(task.id, SHA, 'README.md', true);
    let changes = await client.taskChanges(task.id);
    expect(changes.commits[0]!.files.filter((f) => f.viewed).map((f) => f.path)).toEqual(['README.md']);
    await client.setFileViewed(task.id, SHA, 'README.md', false);
    changes = await client.taskChanges(task.id);
    expect(changes.commits[0]!.files.some((f) => f.viewed)).toBe(false);
  });

  it('needs a note to request changes when no line was commented on since the submission', async () => {
    const { client, repository, task, session } = await setup();
    await client.linkCommit(task.id, SHA);
    client.dev.submitForReview(task.id, session, 'Done');
    await client.addLineComment(task.id, { repositoryId: repository.id, commitSha: SHA, path: 'README.md', side: 'new', lineStart: 1, lineEnd: 1 }, 'Old');
    await client.decideReview(task.id, 'request_changes');
    client.dev.submitForReview(task.id, session, 'Fixed');
    await expect(client.decideReview(task.id, 'request_changes', ' ')).rejects.toMatchObject({ code: 'invalid_input', field: 'note' });
  });

  it('says pull requests are read only in the desktop app', async () => {
    const { client, task } = await setup();
    await client.linkPullRequest(task.id, 'https://github.com/acme/atlas/pull/12');
    const link = (await client.getTask(task.id)).links[0]!;
    expect(await client.pullRequestStatus(link.id)).toMatchObject({ state: 'unavailable', url: 'https://github.com/acme/atlas/pull/12' });
    expect(await client.githubSettings()).toEqual({ enabled: false, cliVersion: null });
    await expect(client.setGithubEnabled(true)).rejects.toMatchObject({ code: 'unavailable' });
  });
});
