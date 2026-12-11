//! Markdown documents in linked repositories, read from and written to disk.
//!
//! The file on disk is the document; nothing is copied into Prodometer's data. A port of
//! the browser preview's `apps/desktop/preview-documents.mjs`, with the same limits
//! (docs/security-model.md, "Confined file access"):
//!
//! * only a folder that exists and holds `.git`;
//! * only `.md` files, by a repository-relative path; absolute paths, drive letters and
//!   `..` are refused, and the real path (after following links) must stay inside the
//!   repository's real path;
//! * only files that already exist: nothing is created or deleted;
//! * at most [`MAX_FILE`] bytes;
//! * a write names the hash of the bytes it replaces and is refused if the file changed;
//!   it goes to a temporary file beside the target and is renamed into place, keeping the
//!   file's line endings and byte-order mark.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use super::outline::{outline, DocumentOutline};
use crate::domain::hash::{hex, sha256};

pub const MAX_FILE: u64 = 4 * 1024 * 1024;
const MAX_FILES: usize = 2000;
const MAX_DEPTH: usize = 8;

/// Folders never searched for documents: tool output, dependencies, caches, worktrees.
pub const SKIPPED_FOLDERS: &[&str] = &[
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "env",
    "__pycache__",
    ".pytest_cache",
    ".ruff_cache",
    ".mypy_cache",
    ".tox",
    "build",
    "dist",
    "out",
    "target",
    "coverage",
    ".coverage",
    ".next",
    ".nuxt",
    ".cache",
    ".turbo",
    ".parcel-cache",
    ".claude",
    ".idea",
    ".vscode",
    "vendor",
];

/// Why a file could not be reached, in words fit to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileError {
    /// The path or request is not acceptable.
    Invalid(String),
    /// The repository folder or the file is not there.
    NotFound(String),
    /// The path leads outside the repository.
    Forbidden(String),
    /// The file changed on disk since it was read.
    Changed(String),
    /// The disk refused (locked, no permission, other I/O).
    Io(String),
}

impl FileError {
    pub fn message(&self) -> &str {
        match self {
            Self::Invalid(m) | Self::NotFound(m) | Self::Forbidden(m) | Self::Changed(m) | Self::Io(m) => m,
        }
    }
}

pub type FileResult<T> = Result<T, FileError>;

fn io(error: std::io::Error) -> FileError {
    match error.kind() {
        std::io::ErrorKind::PermissionDenied => FileError::Io(
            "The file is locked by another program, or Prodometer may not write it. Close it there and try again.".into(),
        ),
        _ => FileError::Io(error.to_string()),
    }
}

pub fn hash_of(bytes: &[u8]) -> String {
    hex(&sha256(bytes))
}

/// The repository-relative path as forward-slash segments.
pub fn check_relative_path(path: &str) -> FileResult<String> {
    let unified = path.trim().replace('\\', "/");
    if unified.is_empty()
        || unified.starts_with('/')
        || unified.contains(':')
        || Path::new(path.trim()).is_absolute()
    {
        return Err(FileError::Invalid("Give a path inside the repository, such as docs/plan.md.".into()));
    }
    if unified.split('/').any(|s| s.is_empty() || s == "." || s == "..") {
        return Err(FileError::Invalid("The path must not contain empty, \".\" or \"..\" parts.".into()));
    }
    if !unified.to_lowercase().ends_with(".md") {
        return Err(FileError::Invalid("Only Markdown (.md) files can be shown here.".into()));
    }
    Ok(unified)
}

/// The real path of a linked repository's folder, which must exist and hold `.git`.
pub fn repository_root(folder: &str) -> FileResult<PathBuf> {
    if !Path::new(folder).is_absolute() {
        return Err(FileError::NotFound("This repository has no folder on this computer.".into()));
    }
    let root = fs::canonicalize(folder)
        .ok()
        .filter(|p| p.is_dir())
        .ok_or_else(|| FileError::NotFound(format!("The folder {folder} does not exist.")))?;
    if fs::symlink_metadata(root.join(".git")).is_err() {
        return Err(FileError::NotFound(format!(
            "{folder} is not a Git repository (it has no .git), so Prodometer does not open files in it."
        )));
    }
    Ok(root)
}

/// The real path of a document inside `root`, checked to be a file inside it.
fn document_path(root: &Path, relative: &str) -> FileResult<(PathBuf, fs::Metadata)> {
    let target = relative.split('/').fold(root.to_path_buf(), |p, s| p.join(s));
    let real = fs::canonicalize(&target).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => {
            FileError::NotFound(format!("{relative} is not in the repository any more."))
        }
        _ => io(e),
    })?;
    if !real.starts_with(root) || real == root {
        return Err(FileError::Forbidden(format!("{relative} leads outside the repository.")));
    }
    let meta = fs::metadata(&real).map_err(io)?;
    if !meta.is_file() {
        return Err(FileError::Invalid(format!("{relative} is not a file.")));
    }
    if meta.len() > MAX_FILE {
        return Err(FileError::Invalid(format!("{relative} is larger than {} MB.", MAX_FILE / 1024 / 1024)));
    }
    Ok((real, meta))
}

fn modified_millis(meta: &fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Encoding {
    pub bom: bool,
    pub crlf: bool,
}

/// The text shown for editing (LF, no BOM) and how to write it back.
pub fn decode(bytes: &[u8]) -> (String, Encoding) {
    let mut text = String::from_utf8_lossy(bytes).into_owned();
    let bom = text.starts_with('\u{feff}');
    if bom {
        text.remove(0);
    }
    let crlf = text.contains("\r\n");
    if crlf {
        text = text.replace("\r\n", "\n");
    }
    (text, Encoding { bom, crlf })
}

/// The bytes to write for edited text, in the line endings and BOM of the file it replaces.
pub fn encode(text: &str, encoding: Encoding) -> Vec<u8> {
    let mut body = text.replace("\r\n", "\n");
    if encoding.crlf {
        body = body.replace('\n', "\r\n");
    }
    if encoding.bom {
        body.insert(0, '\u{feff}');
    }
    body.into_bytes()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileInfo {
    pub path: String,
    pub size: u64,
    pub modified_at: i64,
    pub hash: String,
    pub outline: Option<DocumentOutline>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileContent {
    pub info: FileInfo,
    pub content: String,
    pub crlf: bool,
}

/// Every Markdown file in the repository, skipping [`SKIPPED_FOLDERS`] and links, each with
/// its outline.
pub fn scan(root: &Path) -> Vec<FileInfo> {
    fn walk(folder: &Path, prefix: &str, depth: usize, found: &mut Vec<(FileInfo, String)>) {
        if depth > MAX_DEPTH || found.len() >= MAX_FILES {
            return;
        }
        let Ok(entries) = fs::read_dir(folder) else { return };
        let mut entries: Vec<_> = entries.filter_map(Result::ok).collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            if found.len() >= MAX_FILES {
                return;
            }
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            if kind.is_dir() {
                if !SKIPPED_FOLDERS.contains(&name.to_lowercase().as_str()) {
                    walk(&entry.path(), &path, depth + 1, found);
                }
            } else if kind.is_file() && name.to_lowercase().ends_with(".md") {
                let Ok(meta) = entry.metadata() else { continue };
                if meta.len() > MAX_FILE {
                    continue;
                }
                let Ok(bytes) = fs::read(entry.path()) else { continue };
                let info = FileInfo {
                    path,
                    size: meta.len(),
                    modified_at: modified_millis(&meta),
                    hash: hash_of(&bytes),
                    outline: None,
                };
                found.push((info, decode(&bytes).0));
            }
        }
    }
    let mut found = Vec::new();
    walk(root, "", 0, &mut found);
    let known: Vec<String> = found.iter().map(|(f, _)| f.path.clone()).collect();
    found
        .into_iter()
        .map(|(mut info, text)| {
            info.outline = Some(outline(&text, &info.path, &known));
            info
        })
        .collect()
}

/// The file's text with LF endings, or `NotFound` when it is not there.
pub fn read(root: &Path, relative: &str) -> FileResult<FileContent> {
    let (real, meta) = document_path(root, relative)?;
    let bytes = fs::read(&real).map_err(io)?;
    let (content, encoding) = decode(&bytes);
    Ok(FileContent {
        info: FileInfo {
            path: relative.to_owned(),
            size: meta.len(),
            modified_at: modified_millis(&meta),
            hash: hash_of(&bytes),
            outline: None,
        },
        content,
        crlf: encoding.crlf,
    })
}

/// Writes the file if its bytes still hash to `base_hash`; otherwise writes nothing.
pub fn write(root: &Path, relative: &str, text: &str, base_hash: &str) -> FileResult<FileContent> {
    let (real, _) = document_path(root, relative)?;
    let before = fs::read(&real).map_err(io)?;
    if hash_of(&before) != base_hash {
        return Err(FileError::Changed(format!(
            "{relative} changed on disk after you opened it. Nothing was written."
        )));
    }
    let (_, encoding) = decode(&before);
    let bytes = encode(text, encoding);
    let name = real.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let temp = real.with_file_name(format!(".{name}.prodometer-{}.tmp", std::process::id()));
    if let Err(e) = fs::write(&temp, &bytes).and_then(|()| fs::rename(&temp, &real)) {
        let _ = fs::remove_file(&temp);
        return Err(io(e));
    }
    let meta = fs::metadata(&real).map_err(io)?;
    let (content, encoding) = decode(&bytes);
    Ok(FileContent {
        info: FileInfo {
            path: relative.to_owned(),
            size: meta.len(),
            modified_at: modified_millis(&meta),
            hash: hash_of(&bytes),
            outline: None,
        },
        content,
        crlf: encoding.crlf,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repository() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join(".git")).unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules/pkg")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "# Agents\r\n\r\nRead docs/plan.md first.\r\n").unwrap();
        fs::write(dir.path().join("docs/plan.md"), "\u{feff}# Plan\n").unwrap();
        fs::write(dir.path().join("node_modules/pkg/README.md"), "skip").unwrap();
        dir
    }

    #[test]
    fn paths_must_stay_inside_the_repository() {
        assert!(check_relative_path("docs/plan.md").is_ok());
        assert_eq!(check_relative_path("docs\\plan.md").unwrap(), "docs/plan.md");
        for bad in ["/etc/passwd.md", "../x.md", "a/../b.md", "C:/x.md", "notes.txt", "", "a//b.md"] {
            assert!(check_relative_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn scanning_lists_markdown_and_skips_dependency_folders() {
        let dir = repository();
        let root = repository_root(dir.path().to_str().unwrap()).unwrap();
        let files = scan(&root);
        let paths: Vec<_> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["AGENTS.md", "docs/plan.md"]);
        assert_eq!(files[0].outline.as_ref().unwrap().links, ["docs/plan.md"]);
    }

    #[test]
    fn writes_keep_line_endings_and_refuse_a_stale_hash() {
        let dir = repository();
        let root = repository_root(dir.path().to_str().unwrap()).unwrap();
        let read_back = read(&root, "AGENTS.md").unwrap();
        assert!(read_back.crlf);
        assert_eq!(read_back.content, "# Agents\n\nRead docs/plan.md first.\n");

        let saved = write(&root, "AGENTS.md", "# Agents\n\nChanged.\n", &read_back.info.hash).unwrap();
        assert_eq!(fs::read(root.join("AGENTS.md")).unwrap(), b"# Agents\r\n\r\nChanged.\r\n");
        assert_ne!(saved.info.hash, read_back.info.hash);
        assert!(matches!(
            write(&root, "AGENTS.md", "again", &read_back.info.hash),
            Err(FileError::Changed(_))
        ));
        assert_eq!(fs::read(root.join("AGENTS.md")).unwrap(), b"# Agents\r\n\r\nChanged.\r\n");

        let plan = read(&root, "docs/plan.md").unwrap();
        write(&root, "docs/plan.md", "# Plan 2\n", &plan.info.hash).unwrap();
        assert_eq!(fs::read(root.join("docs/plan.md")).unwrap(), "\u{feff}# Plan 2\n".as_bytes());
        let leftovers: Vec<_> = fs::read_dir(root.join("docs")).unwrap().filter_map(Result::ok).collect();
        assert_eq!(leftovers.len(), 1, "no temporary file is left behind");
        assert!(matches!(read(&root, "missing.md"), Err(FileError::NotFound(_))));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_leaving_the_repository_is_refused() {
        let dir = repository();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.md"), "secret").unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.md"), dir.path().join("leak.md")).unwrap();
        let root = repository_root(dir.path().to_str().unwrap()).unwrap();
        assert!(matches!(read(&root, "leak.md"), Err(FileError::Forbidden(_))));
    }

    #[test]
    fn a_folder_without_git_is_not_opened() {
        let dir = tempfile::tempdir().unwrap();
        assert!(matches!(repository_root(dir.path().to_str().unwrap()), Err(FileError::NotFound(_))));
        assert!(matches!(repository_root("relative"), Err(FileError::NotFound(_))));
    }
}
