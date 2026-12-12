import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NOW, credential, id, insert, listMigrations, migrate, migrationsDir, open, project,
  repoRoot, session, sqlFile, task, tempDir, workspaceDb,
} from './harness.mjs';

const rejects = (fn, pattern) => assert.throws(fn, pattern);

// --- Migrations ------------------------------------------------------------

test('workspace migrations apply cleanly and record their version', () => {
  const db = open();
  const applied = migrate(db, migrationsDir('workspace'));
  const files = listMigrations(migrationsDir('workspace'));
  assert.deepEqual(applied, files.map((f) => f.name));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, files.at(-1).number);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});

test('running migrations again applies nothing', () => {
  const db = workspaceDb();
  assert.deepEqual(migrate(db, migrationsDir('workspace')), []);
});

test('registry migrations apply cleanly', () => {
  const db = open();
  migrate(db, migrationsDir('registry'));
  insert(db, 'workspace', { id: 'w1', name: 'Work', file_name: 'w1.db', created_at: NOW, updated_at: NOW });
  rejects(
    () => insert(db, 'workspace', { id: 'w2', name: 'work', file_name: 'w2.db', created_at: NOW, updated_at: NOW }),
    /UNIQUE/,
  );
  // An archived workspace frees its name.
  db.prepare('UPDATE workspace SET archived_at = ? WHERE id = ?').run(NOW, 'w1');
  insert(db, 'workspace', { id: 'w2', name: 'Work', file_name: 'w2.db', created_at: NOW, updated_at: NOW });
  rejects(
    () => insert(db, 'workspace', { id: 'w3', name: 'X', file_name: '../escape.db', created_at: NOW, updated_at: NOW }),
    /CHECK/,
  );
});

test('a workspace icon is one of the listed names, or none until one is chosen', () => {
  const db = open();
  migrate(db, migrationsDir('registry'));
  const add = (workspaceId, extra = {}) =>
    insert(db, 'workspace', { id: workspaceId, name: workspaceId, file_name: `${workspaceId}.db`, created_at: NOW, updated_at: NOW, ...extra });
  add('plain');
  assert.equal(db.prepare('SELECT icon FROM workspace WHERE id = ?').get('plain').icon, null);
  add('rocket', { icon: 'rocket' });
  add('none', { icon: null });
  rejects(() => add('upper', { icon: 'Rocket' }), /CHECK/);
  rejects(() => add('markup', { icon: '<svg>' }), /CHECK/);
  rejects(() => add('empty', { icon: '' }), /CHECK/);
  rejects(() => db.prepare("UPDATE workspace SET icon = 'castle' WHERE id = 'plain'").run(), /CHECK/);
});

test('a workspace icon colour is one of the folder colour names, or none', () => {
  const db = open();
  migrate(db, migrationsDir('registry'));
  const add = (workspaceId, extra = {}) =>
    insert(db, 'workspace', { id: workspaceId, name: workspaceId, file_name: `${workspaceId}.db`, created_at: NOW, updated_at: NOW, ...extra });
  add('plain');
  assert.equal(db.prepare('SELECT color FROM workspace WHERE id = ?').get('plain').color, null);
  for (const color of ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'grey']) add(`c-${color}`, { color });
  rejects(() => add('upper', { color: 'Blue' }), /CHECK/);
  rejects(() => add('hex', { color: '#84aefa' }), /CHECK/);
  rejects(() => db.prepare("UPDATE workspace SET color = 'magenta' WHERE id = 'plain'").run(), /CHECK/);
  // The same names as a project folder's colour.
  const projectSql = readFileSync(join(migrationsDir('workspace'), '0002_project_color.sql'), 'utf8');
  const names = (text) => [...text.match(/color IN \(([^)]*)\)/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(names(readFileSync(join(migrationsDir('registry'), '0002_workspace_icon.sql'), 'utf8').split('ADD COLUMN color')[1]), names(projectSql));
});

test('the registry accepts exactly the icons the Rust rules list', () => {
  const rust = readFileSync(join(repoRoot, 'crates', 'prodometer-core', 'src', 'domain', 'workspace.rs'), 'utf8');
  const listed = [...rust.match(/WORKSPACE_ICONS: \[&str; \d+\] = \[([^\]]*)\]/)[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
  assert.ok(listed.length > 0);
  const db = open();
  migrate(db, migrationsDir('registry'));
  listed.forEach((icon, i) =>
    insert(db, 'workspace', { id: `w${i}`, name: `w${i}`, file_name: `w${i}.db`, icon, created_at: NOW, updated_at: NOW }),
  );
  const sql = readFileSync(join(migrationsDir('registry'), '0002_workspace_icon.sql'), 'utf8');
  const inSql = [...sql.match(/icon IN \(([^)]*)\)/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(inSql, listed);
});

test('workspaces made before icons existed have none chosen', () => {
  const db = open();
  const [first] = listMigrations(migrationsDir('registry'));
  db.exec(first.sql);
  db.exec(`PRAGMA user_version = ${first.number}`);
  insert(db, 'workspace', { id: 'old', name: 'Old', file_name: 'old.db', created_at: NOW, updated_at: NOW });
  migrate(db, migrationsDir('registry'));
  assert.equal(db.prepare('SELECT icon FROM workspace WHERE id = ?').get('old').icon, null);
});

test('every table is STRICT', () => {
  const db = workspaceDb();
  const loose = db.prepare("SELECT name FROM pragma_table_list WHERE type = 'table' AND schema = 'main' AND strict = 0 AND name NOT LIKE 'sqlite_%'").all();
  assert.deepEqual(loose, []);
});

// --- Workspace isolation ---------------------------------------------------

test('workspaces are separate files that share no rows', () => {
  const { dir, cleanup } = tempDir();
  try {
    const work = workspaceDb(join(dir, 'work.db'));
    const personal = workspaceDb(join(dir, 'personal.db'));
    project(work, { name: 'Work only' });
    assert.equal(work.prepare('SELECT count(*) c FROM project').get().c, 1);
    assert.equal(personal.prepare('SELECT count(*) c FROM project').get().c, 0);
    work.close();
    personal.close();
  } finally {
    cleanup();
  }
});

test('data survives closing and reopening the database', () => {
  const { dir, cleanup } = tempDir();
  try {
    const path = join(dir, 'restart.db');
    let db = workspaceDb(path);
    const p = project(db, { name: 'Survives restart' });
    task(db, p.id, { title: 'Still here' });
    db.close();
    db = workspaceDb(path);
    assert.equal(db.prepare('SELECT name FROM project').get().name, 'Survives restart');
    assert.equal(db.prepare('SELECT title FROM task').get().title, 'Still here');
    db.close();
  } finally {
    cleanup();
  }
});

// --- Projects and repositories ---------------------------------------------

test('a project can have zero or several repositories', () => {
  const db = workspaceDb();
  const p = project(db);
  assert.equal(db.prepare('SELECT count(*) c FROM repository WHERE project_id = ?').get(p.id).c, 0);
  for (const name of ['frontend', 'backend', 'ingestion']) {
    insert(db, 'repository', { id: id('repo'), project_id: p.id, name, local_path: `/work/${name}`, created_at: NOW, updated_at: NOW });
  }
  assert.equal(db.prepare('SELECT count(*) c FROM repository WHERE project_id = ?').get(p.id).c, 3);
  rejects(
    () => insert(db, 'repository', { id: id('repo'), project_id: p.id, name: 'dup', local_path: '/work/frontend', created_at: NOW, updated_at: NOW }),
    /UNIQUE/,
  );
  rejects(
    () => insert(db, 'repository', { id: id('repo'), project_id: p.id, name: 'nowhere', created_at: NOW, updated_at: NOW }),
    /CHECK/,
  );
});

test('project fields are validated', () => {
  const db = workspaceDb();
  rejects(() => project(db, { key: 'lower' }), /CHECK/);
  rejects(() => project(db, { key: 'TOOLONGKEY' }), /CHECK/);
  rejects(() => project(db, { status: 'cancelled' }), /CHECK/);
  rejects(() => project(db, { target_date: '2026-02-31' }), /CHECK/);
  rejects(() => project(db, { manual_progress_pct: 140 }), /CHECK/);
  project(db, { target_date: '2027-03-01', manual_progress_pct: 40 });
});

test('a project folder colour is one of the listed names, blue when not given', () => {
  const db = workspaceDb();
  const plain = project(db);
  assert.equal(db.prepare('SELECT color FROM project WHERE id = ?').get(plain.id).color, 'blue');
  project(db, { color: 'teal' });
  rejects(() => project(db, { color: 'Blue' }), /CHECK/);
  rejects(() => project(db, { color: '#84aefa' }), /CHECK/);
  rejects(() => project(db, { color: null }), /NOT NULL/);
  rejects(() => db.prepare("UPDATE project SET color = 'magenta' WHERE id = ?").run(plain.id), /CHECK/);
});

test('projects made before folder colours existed become blue', () => {
  const db = open();
  const [first] = listMigrations(migrationsDir('workspace'));
  db.exec(first.sql);
  db.exec(`PRAGMA user_version = ${first.number}`);
  const old = project(db);
  migrate(db, migrationsDir('workspace'));
  assert.equal(db.prepare('SELECT color FROM project WHERE id = ?').get(old.id).color, 'blue');
});

test('foreign keys are enforced', () => {
  const db = workspaceDb();
  rejects(
    () => insert(db, 'task', { id: 't', project_id: 'missing', number: 1, title: 'Orphan', rank: 'a', created_at: NOW, updated_at: NOW }),
    /FOREIGN KEY/,
  );
});

// --- Tasks -----------------------------------------------------------------

test('task numbers are unique per project', () => {
  const db = workspaceDb();
  const a = project(db);
  const b = project(db);
  task(db, a.id);
  task(db, b.id); // number 1 in another project is fine
  rejects(
    () => insert(db, 'task', { id: id('task'), project_id: a.id, number: 1, title: 'Dup', rank: 'b', created_at: NOW, updated_at: NOW }),
    /UNIQUE/,
  );
});

test('the schema refuses a task completed by anything other than a human', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id);
  const done = (kind) =>
    db.prepare("UPDATE task SET status = 'done', completed_at = ?, completed_by_kind = ? WHERE id = ?").run(NOW, kind, t.id);
  rejects(() => done('agent'), /CHECK/);
  rejects(() => done(null), /CHECK/);
  rejects(() => db.prepare("UPDATE task SET status = 'done' WHERE id = ?").run(t.id), /CHECK/);
  done('human');
  assert.equal(db.prepare('SELECT status FROM task WHERE id = ?').get(t.id).status, 'done');
});

test('in review requires a pending review', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id);
  rejects(() => db.prepare("UPDATE task SET status = 'in_review' WHERE id = ?").run(t.id), /CHECK/);
  db.prepare("UPDATE task SET status = 'in_review', review_state = 'pending', review_submitted_at = ? WHERE id = ?").run(NOW, t.id);
});

test('blocked is independent of status and needs a reason', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id, { status: 'in_progress' });
  rejects(() => db.prepare('UPDATE task SET is_blocked = 1 WHERE id = ?').run(t.id), /CHECK/);
  db.prepare("UPDATE task SET is_blocked = 1, blocked_reason = 'Waiting on access', blocked_at = ? WHERE id = ?").run(NOW, t.id);
  const row = db.prepare('SELECT status, is_blocked FROM task WHERE id = ?').get(t.id);
  assert.deepEqual({ ...row }, { status: 'in_progress', is_blocked: 1 });
});

test('an agent assignment must point at a session', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id);
  rejects(
    () => db.prepare("UPDATE task SET assignee_kind = 'agent', claimed_at = ? WHERE id = ?").run(NOW, t.id),
    /CHECK/,
  );
  db.prepare("UPDATE task SET assignee_kind = 'human', claimed_at = ? WHERE id = ?").run(NOW, t.id);
});

test('a task cannot depend on itself', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id);
  rejects(() => insert(db, 'task_dependency', { task_id: t.id, depends_on_task_id: t.id, created_at: NOW }), /CHECK/);
});

test('task links are validated and de-duplicated', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id);
  const link = (over) => insert(db, 'task_link', { id: id('link'), task_id: t.id, added_by_kind: 'human', created_at: NOW, ...over });
  link({ kind: 'commit', commit_sha: '0123abc' });
  rejects(() => link({ kind: 'commit', commit_sha: '0123abc' }), /UNIQUE/);
  rejects(() => link({ kind: 'commit', commit_sha: 'not-a-sha!' }), /CHECK/);
  rejects(() => link({ kind: 'commit' }), /CHECK/);
  rejects(() => link({ kind: 'pull_request' }), /CHECK/);
  link({ kind: 'pull_request', url: 'https://example.invalid/pull/1' });
});

// --- Reviewing a task's changes ----------------------------------------------

test('a line comment points at real lines of a commit', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id);
  const comment = () => {
    const c = id('comment');
    insert(db, 'task_comment', { id: c, task_id: t.id, author_kind: 'human', body: 'Round it', created_at: NOW });
    return c;
  };
  const anchor = (over) =>
    insert(db, 'task_comment_anchor', { comment_id: comment(), commit_sha: '0123abc', path: 'src/a.rs', side: 'new', line_start: 2, line_end: 3, ...over });
  anchor({});
  rejects(() => anchor({ commit_sha: 'HEAD' }), /CHECK/);
  rejects(() => anchor({ side: 'both' }), /CHECK/);
  rejects(() => anchor({ line_start: 0 }), /CHECK/);
  rejects(() => anchor({ line_start: 4, line_end: 3 }), /CHECK/);
  rejects(() => anchor({ path: '/etc/passwd' }), /CHECK/);
  rejects(() => anchor({ path: '' }), /CHECK/);
  // The anchor goes with its comment.
  const kept = db.prepare('SELECT count(*) AS n FROM task_comment_anchor').get().n;
  db.prepare('DELETE FROM task_comment WHERE task_id = ?').run(t.id);
  assert.equal(kept, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM task_comment_anchor').get().n, 0);
});

test('a file is marked looked at once per commit', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id);
  const viewed = (over) => insert(db, 'task_file_viewed', { task_id: t.id, commit_sha: '0123abc', path: 'src/a.rs', viewed_at: NOW, ...over });
  viewed({});
  rejects(() => viewed({}), /UNIQUE|PRIMARY KEY/);
  viewed({ commit_sha: '0123abd' });
  rejects(() => viewed({ commit_sha: 'zzzzzzz' }), /CHECK/);
  rejects(() => viewed({ path: '/abs', commit_sha: '0123abe' }), /CHECK/);
});

test('files to look at closely stay inside the repository', () => {
  const db = workspaceDb();
  const p = project(db);
  const t = task(db, p.id);
  const focus = (over) => insert(db, 'task_review_focus', { id: id('focus'), task_id: t.id, path: 'src/a.rs', sort_order: 0, created_at: NOW, ...over });
  focus({ note: 'The formula' });
  for (const path of ['', '/abs', '..', '../up', 'src/../../up', 'src/..']) {
    rejects(() => focus({ path }), /CHECK/, path);
  }
  rejects(() => focus({ note: 'x'.repeat(1001) }), /CHECK/);
});

// --- Claiming --------------------------------------------------------------

function claimFixture(db) {
  const p = project(db);
  const c = credential(db);
  const t = task(db, p.id, { status: 'todo' });
  return { p, c, t };
}

test('claiming assigns the task and moves it to in progress', () => {
  const db = workspaceDb();
  const { p, c, t } = claimFixture(db);
  const s = session(db, c.id, p.id);
  const claim = db.prepare(sqlFile('task_claim.sql'));
  const rows = claim.all({ ':task_id': t.id, ':session_id': s.id, ':now': NOW + 1 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'in_progress');
  const row = db.prepare('SELECT assignee_kind, assignee_session_id, version FROM task WHERE id = ?').get(t.id);
  assert.deepEqual({ ...row }, { assignee_kind: 'agent', assignee_session_id: s.id, version: 2 });
});

test('a second claim on the same task is refused', () => {
  const db = workspaceDb();
  const { p, c, t } = claimFixture(db);
  const first = session(db, c.id, p.id);
  const second = session(db, c.id, p.id);
  const claim = db.prepare(sqlFile('task_claim.sql'));
  assert.equal(claim.all({ ':task_id': t.id, ':session_id': first.id, ':now': NOW }).length, 1);
  assert.equal(claim.all({ ':task_id': t.id, ':session_id': second.id, ':now': NOW }).length, 0);
  assert.equal(db.prepare('SELECT assignee_session_id s FROM task WHERE id = ?').get(t.id).s, first.id);
});

test('blocked, finished and dependency-gated tasks cannot be claimed', () => {
  const db = workspaceDb();
  const { p, c } = claimFixture(db);
  const s = session(db, c.id, p.id);
  const claim = db.prepare(sqlFile('task_claim.sql'));
  const tryClaim = (t) => claim.all({ ':task_id': t.id, ':session_id': s.id, ':now': NOW }).length;

  const blocked = task(db, p.id, { status: 'todo', is_blocked: 1, blocked_reason: 'Waiting', blocked_at: NOW });
  assert.equal(tryClaim(blocked), 0);

  const inReview = task(db, p.id, { status: 'in_review', review_state: 'pending' });
  assert.equal(tryClaim(inReview), 0);

  const prerequisite = task(db, p.id, { status: 'todo' });
  const gated = task(db, p.id, { status: 'todo' });
  insert(db, 'task_dependency', { task_id: gated.id, depends_on_task_id: prerequisite.id, created_at: NOW });
  assert.equal(tryClaim(gated), 0);
  db.prepare("UPDATE task SET status = 'done', completed_at = ?, completed_by_kind = 'human' WHERE id = ?").run(NOW, prerequisite.id);
  assert.equal(tryClaim(gated), 1);
});

test('when many processes race for one task exactly one wins', async () => {
  const { dir, cleanup } = tempDir();
  try {
    const path = join(dir, 'race.db');
    const db = workspaceDb(path);
    const { p, c, t } = claimFixture(db);
    const workers = 8;
    const sessions = Array.from({ length: workers }, () => session(db, c.id, p.id));
    db.close();

    const worker = fileURLToPath(new URL('./claim-worker.mjs', import.meta.url));
    const startAt = Date.now() + 1500;
    const results = await Promise.all(
      sessions.map(
        (s) =>
          new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [worker, path, t.id, s.id, String(startAt)]);
            let out = '';
            let err = '';
            child.stdout.on('data', (d) => (out += d));
            child.stderr.on('data', (d) => (err += d));
            child.on('error', reject);
            child.on('close', (code) => (code === 0 ? resolve({ out, session: s.id }) : reject(new Error(`worker exited ${code}: ${err}`))));
          }),
      ),
    );

    const winners = results.filter((r) => r.out === 'claimed');
    assert.equal(winners.length, 1, `expected one winner, got ${results.map((r) => r.out).join(',')}`);
    assert.equal(results.filter((r) => r.out === 'refused').length, workers - 1);

    const check = open(path);
    const row = check.prepare('SELECT assignee_session_id s, status, version FROM task WHERE id = ?').get(t.id);
    assert.equal(row.s, winners[0].session);
    assert.equal(row.status, 'in_progress');
    assert.equal(row.version, 2);
    check.close();
  } finally {
    cleanup();
  }
});

// --- Context ---------------------------------------------------------------

function record(db, projectId, over = {}) {
  return insert(db, 'context_record', {
    id: id('ctx'), project_id: projectId, category: 'persistent', title: 'Architecture', body: 'v1',
    content_hash: 'h1', created_by_kind: 'human', created_at: NOW, updated_at: NOW, ...over,
  });
}

test('historical context cannot be rewritten', () => {
  const db = workspaceDb();
  const p = project(db);
  const old = record(db, p.id, { category: 'historical', title: 'Chose SQLite' });
  rejects(() => db.prepare("UPDATE context_record SET body = 'rewritten' WHERE id = ?").run(old.id), /append-only/);
  rejects(() => db.prepare("UPDATE context_record SET category = 'working' WHERE id = ?").run(old.id), /append-only/);
  // A correction is a new record that points at the old one.
  record(db, p.id, { category: 'historical', title: 'Correction', supersedes_id: old.id });
  // Persistent and working records stay editable.
  const live = record(db, p.id);
  db.prepare("UPDATE context_record SET body = 'v2', content_hash = 'h2', version = version + 1 WHERE id = ?").run(live.id);
});

test('revisions are immutable and target exactly one thing', () => {
  const db = workspaceDb();
  const p = project(db);
  const r = record(db, p.id);
  const rev = (over) => insert(db, 'context_revision', {
    id: id('rev'), content: 'v1', content_hash: 'h1', source: 'initial', actor_kind: 'human', created_at: NOW, ...over,
  });
  const first = rev({ record_id: r.id });
  rejects(() => rev({}), /CHECK/);
  rejects(() => db.prepare("UPDATE context_revision SET content = 'tampered' WHERE id = ?").run(first.id), /immutable/);
});

test('document paths cannot escape the repository', () => {
  const db = workspaceDb();
  const p = project(db);
  const repo = insert(db, 'repository', { id: id('repo'), project_id: p.id, name: 'app', local_path: '/work/app', created_at: NOW, updated_at: NOW });
  const doc = (relative_path) =>
    insert(db, 'context_document', { id: id('doc'), repository_id: repo.id, relative_path, created_at: NOW, updated_at: NOW });
  doc('AGENTS.md');
  doc('packages/api/AGENTS.md');
  doc('docs/notes..draft.md');
  for (const bad of ['../secrets.txt', 'docs/../../etc/passwd', '/etc/passwd', 'C:/Windows/win.ini', 'docs\\..\\x', '..', 'a/..']) {
    rejects(() => doc(bad), /CHECK/, `should reject ${bad}`);
  }
  rejects(() => doc('AGENTS.md'), /UNIQUE/);
});

test('proposals must carry the base hash of what they change', () => {
  const db = workspaceDb();
  const p = project(db);
  const r = record(db, p.id);
  const proposal = (over) => insert(db, 'context_proposal', {
    id: id('prop'), project_id: p.id, proposed_content: 'v2', created_at: NOW, updated_at: NOW, ...over,
  });
  rejects(() => proposal({ target_kind: 'record', record_id: r.id }), /CHECK/);
  const ok = proposal({ target_kind: 'record', record_id: r.id, base_hash: 'h1', base_content: 'v1' });
  proposal({ target_kind: 'new_record', new_record_title: 'Security requirements' });
  // A decision needs a timestamp, and an undecided proposal cannot have one.
  rejects(() => db.prepare("UPDATE context_proposal SET status = 'approved' WHERE id = ?").run(ok.id), /CHECK/);
  db.prepare("UPDATE context_proposal SET status = 'approved', decided_at = ? WHERE id = ?").run(NOW, ok.id);
});

// --- Activity and Inbox ----------------------------------------------------

test('activity events are append-only and integration events are de-duplicated', () => {
  const db = workspaceDb();
  const p = project(db);
  const event = (over) => insert(db, 'activity_event', {
    id: id('evt'), occurred_at: NOW, event_type: 'task.created', source: 'human', description: 'Created a task', project_id: p.id, ...over,
  });
  const e = event({});
  rejects(() => db.prepare("UPDATE activity_event SET description = 'edited' WHERE id = ?").run(e.id), /append-only/);
  event({ source: 'integration', dedupe_key: 'github:pr:1:opened' });
  rejects(() => event({ source: 'integration', dedupe_key: 'github:pr:1:opened' }), /UNIQUE/);
  rejects(() => event({ metadata: '{not json' }), /CHECK/);
  event({ metadata: '{"from":"todo","to":"in_progress"}' });
});

test('only one open notification exists per underlying item', () => {
  const db = workspaceDb();
  const note = (over) => insert(db, 'notification', {
    id: id('note'), kind: 'task_review', title: 'Review needed', dedupe_key: 'task_review:t1', created_at: NOW, updated_at: NOW, ...over,
  });
  const first = note({});
  rejects(() => note({}), /UNIQUE/);
  db.prepare("UPDATE notification SET state = 'resolved', closed_at = ? WHERE id = ?").run(NOW, first.id);
  note({}); // the same item can raise a new notification once the old one is closed
  rejects(() => note({ dedupe_key: 'other', state: 'dismissed' }), /CHECK/);
});

// --- Business value --------------------------------------------------------

test('verified value needs evidence, projected value does not', () => {
  const db = workspaceDb();
  const p = project(db);
  const entry = (over) => insert(db, 'value_entry', {
    id: id('val'), project_id: p.id, category: 'cost_avoidance', label: 'Vendor licence avoided',
    amount_minor: 12_000_00, created_at: NOW, updated_at: NOW, ...over,
  });
  entry({});
  rejects(() => entry({ certainty: 'verified' }), /CHECK/);
  rejects(() => entry({ certainty: 'verified', verified_at: NOW }), /CHECK/);
  entry({ certainty: 'verified', verified_at: NOW, evidence: 'Signed-off invoice comparison' });
  rejects(() => entry({ amount_minor: -5 }), /CHECK/);
  rejects(() => entry({ amount_minor: null }), /CHECK/);
  rejects(() => entry({ period_start: '2027-01-01', period_end: '2026-01-01' }), /CHECK/);
  entry({ category: 'hours_saved', amount_minor: null, hours_hundredths: 1250, cadence: 'monthly' });
  rejects(() => entry({ category: 'hours_saved', amount_minor: null }), /CHECK/);
});

// --- Deletion --------------------------------------------------------------

test('deleting a project removes everything that belongs to it', () => {
  const db = workspaceDb();
  const keep = project(db);
  task(db, keep.id);
  const p = project(db);
  const repo = insert(db, 'repository', { id: id('repo'), project_id: p.id, name: 'app', local_path: '/work/app', created_at: NOW, updated_at: NOW });
  const c = credential(db);
  insert(db, 'agent_credential_project', { credential_id: c.id, project_id: p.id });
  const s = session(db, c.id, p.id, { repository_id: repo.id });
  const t = task(db, p.id, { status: 'todo' });
  db.prepare(sqlFile('task_claim.sql')).all({ ':task_id': t.id, ':session_id': s.id, ':now': NOW });
  db.prepare('UPDATE agent_session SET task_id = ? WHERE id = ?').run(t.id, s.id);
  insert(db, 'work_scope', { id: id('scope'), session_id: s.id, repository_id: repo.id, path_pattern: 'src/map/', created_at: NOW });
  insert(db, 'task_comment', { id: id('c'), task_id: t.id, kind: 'progress', author_kind: 'agent', author_session_id: s.id, body: 'Halfway', created_at: NOW });
  const hist = record(db, p.id, { category: 'historical', created_by_kind: 'agent', created_by_session_id: s.id });
  insert(db, 'context_revision', { id: id('rev'), record_id: hist.id, content: 'v1', content_hash: 'h1', source: 'initial', actor_kind: 'agent', actor_session_id: s.id, created_at: NOW });
  const doc = insert(db, 'context_document', { id: id('doc'), repository_id: repo.id, relative_path: 'AGENTS.md', created_at: NOW, updated_at: NOW });
  insert(db, 'context_proposal', { id: id('prop'), project_id: p.id, target_kind: 'document', document_id: doc.id, proposed_content: 'x', base_hash: 'h', proposed_by_session_id: s.id, created_at: NOW, updated_at: NOW });
  insert(db, 'activity_event', { id: id('evt'), occurred_at: NOW, event_type: 'task.claimed', source: 'agent', actor_session_id: s.id, project_id: p.id, description: 'Claimed' });
  insert(db, 'activity_event', { id: id('evt'), occurred_at: NOW, event_type: 'workspace.note', source: 'agent', actor_session_id: s.id, description: 'Not tied to a project' });
  insert(db, 'notification', { id: id('note'), kind: 'agent_blocker', title: 'Blocked', project_id: p.id, created_at: NOW, updated_at: NOW });
  const comm = insert(db, 'communication', { id: id('comm'), project_id: p.id, subject: 'Request', occurred_at: NOW, created_at: NOW, updated_at: NOW });
  insert(db, 'communication_task', { communication_id: comm.id, task_id: t.id, created_at: NOW });
  insert(db, 'value_entry', { id: id('val'), project_id: p.id, category: 'savings', label: 'Saving', amount_minor: 100, created_at: NOW, updated_at: NOW });

  db.prepare('DELETE FROM project WHERE id = ?').run(p.id);

  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  for (const table of ['repository', 'agent_session', 'work_scope', 'context_record', 'context_revision', 'context_document', 'context_proposal', 'notification', 'value_entry', 'task_comment', 'communication_task']) {
    assert.equal(db.prepare(`SELECT count(*) c FROM ${table}`).get().c, 0, `${table} should be empty`);
  }
  assert.equal(db.prepare('SELECT count(*) c FROM task').get().c, 1, 'the other project keeps its task');
  // The communication survives, detached; so does the workspace-level event, without its actor link.
  assert.equal(db.prepare('SELECT project_id FROM communication').get().project_id, null);
  const orphan = db.prepare("SELECT actor_session_id FROM activity_event WHERE event_type = 'workspace.note'").get();
  assert.equal(orphan.actor_session_id, null);
});
