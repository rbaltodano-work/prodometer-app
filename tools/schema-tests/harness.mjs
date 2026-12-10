// Test harness for the SQL schema. Uses only Node built-ins (node:sqlite, node:test).
//
// `migrate` mirrors the migration runner the Rust core uses: apply numbered files in
// order, each in its own transaction, and record progress in PRAGMA user_version.

import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, '..', '..');
export const migrationsDir = (name) => join(repoRoot, 'crates', 'prodometer-core', 'migrations', name);
export const sqlFile = (name) =>
  readFileSync(join(repoRoot, 'crates', 'prodometer-core', 'src', 'persistence', 'sql', name), 'utf8');

export function listMigrations(dir) {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((f) => ({ number: Number(f.slice(0, 4)), name: f, sql: readFileSync(join(dir, f), 'utf8') }));
}

export function open(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 10000');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  return db;
}

/** Applies pending migrations. Returns the names of the files that were applied. */
export function migrate(db, dir) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  const applied = [];
  for (const m of listMigrations(dir)) {
    if (m.number <= current) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(m.sql);
      db.exec(`PRAGMA user_version = ${m.number}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`migration ${m.name} failed: ${err.message}`);
    }
    applied.push(m.name);
  }
  return applied;
}

export function workspaceDb(path) {
  const db = open(path);
  migrate(db, migrationsDir('workspace'));
  return db;
}

export function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'prodometer-schema-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

// --- Fixture helpers. All data is fictional. -------------------------------

let counter = 0;
export const id = (prefix = 'id') => `${prefix}-${String(++counter).padStart(6, '0')}`;
export const NOW = 1_800_000_000_000;

export function insert(db, table, row) {
  const cols = Object.keys(row);
  const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  db.prepare(sql).run(...cols.map((c) => row[c]));
  return row;
}

export function project(db, over = {}) {
  const n = ++counter;
  return insert(db, 'project', {
    id: `project-${n}`,
    key: `P${n}`.slice(0, 8),
    name: `Project ${n}`,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  });
}

export function task(db, projectId, over = {}) {
  const number = db.prepare('SELECT next_task_number n FROM project WHERE id = ?').get(projectId).n;
  db.prepare('UPDATE project SET next_task_number = next_task_number + 1 WHERE id = ?').run(projectId);
  return insert(db, 'task', {
    id: id('task'),
    project_id: projectId,
    number,
    title: `Task ${number}`,
    rank: `a${String(number).padStart(4, '0')}`,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  });
}

export function credential(db, over = {}) {
  const cid = id('cred');
  return insert(db, 'agent_credential', {
    id: cid,
    label: 'Test agent',
    token_hash: `hash-${cid}`,
    token_hint: 'hst_abcd',
    created_at: NOW,
    ...over,
  });
}

export function session(db, credentialId, projectId, over = {}) {
  return insert(db, 'agent_session', {
    id: id('session'),
    credential_id: credentialId,
    project_id: projectId,
    agent_name: 'agent-under-test',
    started_at: NOW,
    last_seen_at: NOW,
    ...over,
  });
}
