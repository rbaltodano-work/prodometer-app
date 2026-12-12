//! SQLite storage: opening a database file, applying migrations, and the SQL that encodes
//! a rule.
//!
//! Each database is migrated with the numbered files in `migrations/`, applied in order,
//! each in its own transaction, with progress recorded in `PRAGMA user_version`. Before a
//! database that already holds data is migrated, a copy is written beside it.

use std::fmt;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};

/// Claims a task for an agent session in one statement. See the file for its parameters.
pub(crate) const TASK_CLAIM_SQL: &str = include_str!("sql/task_claim.sql");

/// One numbered schema file.
#[derive(Debug, Clone, Copy)]
pub struct Migration {
    pub number: i64,
    pub name: &'static str,
    pub sql: &'static str,
}

/// The schema of a workspace database, one file per workspace.
pub const WORKSPACE_MIGRATIONS: &[Migration] = &[
    Migration {
        number: 1,
        name: "0001_initial.sql",
        sql: include_str!("../../migrations/workspace/0001_initial.sql"),
    },
    Migration {
        number: 2,
        name: "0002_project_color.sql",
        sql: include_str!("../../migrations/workspace/0002_project_color.sql"),
    },
    Migration {
        number: 3,
        name: "0003_document_modified.sql",
        sql: include_str!("../../migrations/workspace/0003_document_modified.sql"),
    },
    Migration {
        number: 4,
        name: "0004_review.sql",
        sql: include_str!("../../migrations/workspace/0004_review.sql"),
    },
];

/// The schema of the registry, which lists the workspaces on this machine.
pub const REGISTRY_MIGRATIONS: &[Migration] = &[
    Migration {
        number: 1,
        name: "0001_initial.sql",
        sql: include_str!("../../migrations/registry/0001_initial.sql"),
    },
    Migration {
        number: 2,
        name: "0002_workspace_icon.sql",
        sql: include_str!("../../migrations/registry/0002_workspace_icon.sql"),
    },
];

#[derive(Debug)]
pub enum StorageError {
    Sqlite(rusqlite::Error),
    Io(std::io::Error),
    /// The file was written by a newer Prodometer. Opening it would risk damaging it.
    NewerSchema {
        found: i64,
        supported: i64,
    },
    /// A migration failed and was rolled back. The database is as it was before.
    Migration {
        name: &'static str,
        source: rusqlite::Error,
    },
}

impl fmt::Display for StorageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Sqlite(e) => write!(f, "database error: {e}"),
            Self::Io(e) => write!(f, "file error: {e}"),
            Self::NewerSchema { found, supported } => write!(
                f,
                "this data was written by a newer version of Prodometer (schema {found}; this version reads up to {supported})"
            ),
            Self::Migration { name, source } => write!(f, "updating the database with {name} failed: {source}"),
        }
    }
}

impl std::error::Error for StorageError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Sqlite(e) | Self::Migration { source: e, .. } => Some(e),
            Self::Io(e) => Some(e),
            Self::NewerSchema { .. } => None,
        }
    }
}

impl From<rusqlite::Error> for StorageError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Sqlite(e)
    }
}

impl From<std::io::Error> for StorageError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}

/// Opens (creating if needed) a database file and brings its schema up to date.
pub fn open(path: &Path, migrations: &[Migration]) -> Result<Connection, StorageError> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    configure(&conn)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    let current = user_version(&conn)?;
    if current > 0 && current < latest(migrations) {
        back_up(&conn, path, current)?;
    }
    migrate(&conn, migrations)?;
    Ok(conn)
}

/// An in-memory database with the full schema, for tests.
pub fn open_in_memory(migrations: &[Migration]) -> Result<Connection, StorageError> {
    let conn = Connection::open_in_memory()?;
    configure(&conn)?;
    migrate(&conn, migrations)?;
    Ok(conn)
}

fn configure(conn: &Connection) -> Result<(), StorageError> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.busy_timeout(std::time::Duration::from_secs(10))?;
    Ok(())
}

fn user_version(conn: &Connection) -> Result<i64, StorageError> {
    Ok(conn.pragma_query_value(None, "user_version", |row| row.get(0))?)
}

fn latest(migrations: &[Migration]) -> i64 {
    migrations.last().map_or(0, |m| m.number)
}

/// Applies every migration newer than the database. Returns the names applied.
pub fn migrate(conn: &Connection, migrations: &[Migration]) -> Result<Vec<&'static str>, StorageError> {
    let current = user_version(conn)?;
    let supported = latest(migrations);
    if current > supported {
        return Err(StorageError::NewerSchema { found: current, supported });
    }
    let mut applied = Vec::new();
    for m in migrations.iter().filter(|m| m.number > current) {
        let result = (|| {
            conn.execute_batch("BEGIN IMMEDIATE")?;
            conn.execute_batch(m.sql)?;
            conn.pragma_update(None, "user_version", m.number)?;
            conn.execute_batch("COMMIT")
        })();
        if let Err(source) = result {
            // Leave the database exactly as it was before this file.
            let _ = conn.execute_batch("ROLLBACK");
            return Err(StorageError::Migration { name: m.name, source });
        }
        applied.push(m.name);
    }
    Ok(applied)
}

/// Writes a consistent copy of the database beside it, named after the schema version it
/// holds, before that schema is changed. An existing copy is never overwritten.
fn back_up(conn: &Connection, path: &Path, version: i64) -> Result<PathBuf, StorageError> {
    let base =
        path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "database".into());
    let mut n = 0;
    let target = loop {
        let suffix = if n == 0 { String::new() } else { format!(".{n}") };
        let candidate = path.with_file_name(format!("{base}.schema-{version}.backup{suffix}"));
        if !candidate.exists() {
            break candidate;
        }
        n += 1;
    };
    // VACUUM INTO includes what is still in the write-ahead log, which a file copy would miss.
    conn.execute("VACUUM INTO ?1", [target.to_string_lossy()])?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every migration file on disk is listed, in order, and nothing else is.
    #[test]
    fn migration_lists_match_the_files() {
        for (dir, list) in [("workspace", WORKSPACE_MIGRATIONS), ("registry", REGISTRY_MIGRATIONS)] {
            let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations").join(dir);
            let mut files: Vec<String> = std::fs::read_dir(&path)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .filter(|n| n.ends_with(".sql"))
                .collect();
            files.sort();
            let listed: Vec<String> = list.iter().map(|m| m.name.to_owned()).collect();
            assert_eq!(files, listed, "migrations/{dir}");
            for (i, m) in list.iter().enumerate() {
                assert_eq!(m.number, i64::try_from(i).unwrap() + 1);
                assert!(m.name.starts_with(&format!("{:04}_", m.number)));
            }
        }
    }

    #[test]
    fn a_new_file_gets_the_full_schema_with_foreign_keys_on() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("w.sqlite3");
        let conn = open(&path, WORKSPACE_MIGRATIONS).unwrap();
        assert_eq!(user_version(&conn).unwrap(), latest(WORKSPACE_MIGRATIONS));
        let fk: i64 = conn.pragma_query_value(None, "foreign_keys", |r| r.get(0)).unwrap();
        assert_eq!(fk, 1);
        let mode: String = conn.pragma_query_value(None, "journal_mode", |r| r.get(0)).unwrap();
        assert_eq!(mode, "wal");
        drop(conn);
        // Reopening applies nothing and makes no backup.
        let conn = open(&path, WORKSPACE_MIGRATIONS).unwrap();
        assert!(migrate(&conn, WORKSPACE_MIGRATIONS).unwrap().is_empty());
        assert_eq!(
            std::fs::read_dir(dir.path())
                .unwrap()
                .filter(|e| { e.as_ref().unwrap().file_name().to_string_lossy().contains("backup") })
                .count(),
            0
        );
    }

    #[test]
    fn a_database_from_a_newer_prodometer_is_refused() {
        let conn = open_in_memory(REGISTRY_MIGRATIONS).unwrap();
        conn.pragma_update(None, "user_version", 99).unwrap();
        match migrate(&conn, REGISTRY_MIGRATIONS) {
            Err(StorageError::NewerSchema { found: 99, supported: 2 }) => {}
            other => panic!("unexpected: {other:?}"),
        }
    }

    #[test]
    fn a_failed_migration_is_rolled_back_and_an_older_file_is_backed_up_first() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("r.sqlite3");
        drop(open(&path, REGISTRY_MIGRATIONS).unwrap());

        let next = [
            REGISTRY_MIGRATIONS[0],
            REGISTRY_MIGRATIONS[1],
            Migration {
                number: 3,
                name: "0003_bad.sql",
                sql: "CREATE TABLE extra (x INTEGER); SELECT * FROM missing;",
            },
        ];
        match open(&path, &next) {
            Err(StorageError::Migration { name: "0003_bad.sql", .. }) => {}
            other => panic!("unexpected: {other:?}"),
        }
        let backup = dir.path().join("r.sqlite3.schema-2.backup");
        assert!(backup.exists(), "backup written before migrating");

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn).unwrap(), 2);
        let extra: i64 = conn
            .query_row("SELECT count(*) FROM sqlite_schema WHERE name = 'extra'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(extra, 0, "the failed migration left nothing behind");
        drop(conn);

        // A second attempt keeps the first backup and writes another.
        let _ = open(&path, &next);
        assert!(dir.path().join("r.sqlite3.schema-2.backup.1").exists());
    }
}
