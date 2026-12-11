//! Reads linked repositories with the `git` program. Read-only, never stored.
//!
//! The same rules as the browser preview's reader (`apps/desktop/preview-git.mjs`), which
//! this ports:
//!
//! * read-only subcommands only (rev-parse, status, log, config, symbolic-ref, diff), never
//!   anything that stages, commits, fetches, pushes or merges;
//! * run with an argument array, never a shell string;
//! * optional locks off (`GIT_OPTIONAL_LOCKS=0`) and `core.fsmonitor` off, so a read never
//!   contends with the person's own commands and a repository's config cannot make a read
//!   start another program;
//! * Git's own safe.directory check is left alone: a folder owned by someone else is
//!   reported, not read;
//! * a diff runs `--no-ext-diff --no-textconv`, so no diff driver or text converter runs,
//!   and its output is capped. Against the upstream it compares the index, and commits
//!   compare with commits; whatever reads the working tree (`status`, and the diff of
//!   uncommitted changes) switches off every filter driver the repository's configuration
//!   names, so no clean filter runs. New, untracked files are read here, as text;
//! * `log.showSignature` is off, so reading history never starts gpg.

use std::path::Path;
use std::time::Duration;

use serde::Serialize;

use super::process::{self, RunError};

const RECENT_COMMITS: usize = 30;
const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_OUTPUT: usize = 8 * 1024 * 1024;
const FIELD: char = '\x1f';
const RECORD: char = '\x1e';

pub const MAX_DIFF_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_DIFF_FILES: usize = 300;
pub const MAX_DIFF_LINES: usize = 20_000;
pub const MAX_FILE_LINES: usize = 2_000;

// ---- Shapes (mirror RepositoryStatus and RepositoryDiff in domain/types.ts) ----------

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryCommit {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub subject: String,
    pub body: String,
    pub author: String,
    pub committed_at: i64,
    pub files_changed: u32,
    pub insertions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Upstream {
    pub name: String,
    pub ahead: u32,
    pub behind: u32,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    pub staged: u32,
    pub unstaged: u32,
    pub untracked: u32,
    pub conflicted: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryStatus {
    pub repository_id: String,
    /// ok, no_folder, missing, not_repository, unsafe, git_missing, unavailable or error.
    pub state: &'static str,
    pub message: Option<String>,
    pub checked_at: i64,
    pub root: Option<String>,
    pub branch: Option<String>,
    pub head_hash: Option<String>,
    pub upstream: Option<Upstream>,
    pub changes: Option<Changes>,
    pub recent_commits: Vec<RepositoryCommit>,
    pub remote_url: Option<String>,
    pub default_branch: Option<String>,
}

impl RepositoryStatus {
    pub fn unread(
        repository_id: &str,
        state: &'static str,
        message: impl Into<String>,
        checked_at: i64,
    ) -> Self {
        Self {
            repository_id: repository_id.to_owned(),
            state,
            message: Some(message.into()),
            checked_at,
            root: None,
            branch: None,
            head_hash: None,
            upstream: None,
            changes: None,
            recent_commits: Vec::new(),
            remote_url: None,
            default_branch: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    /// context, added or removed.
    pub kind: &'static str,
    pub text: String,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub header: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffFile {
    pub path: String,
    pub old_path: Option<String>,
    /// added, removed, modified or renamed.
    pub change: &'static str,
    pub binary: bool,
    pub insertions: u32,
    pub deletions: u32,
    pub hunks: Vec<DiffHunk>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryDiff {
    pub repository_id: String,
    /// upstream, uncommitted, branch or commit: what was compared (see [`DiffSource`]).
    pub source: &'static str,
    /// ok, no_upstream, no_base, no_commits, no_commit, too_large, git_missing, no_folder,
    /// unavailable or error.
    pub state: &'static str,
    pub message: Option<String>,
    pub checked_at: i64,
    pub base: Option<String>,
    pub base_hash: Option<String>,
    pub fetched_at: Option<i64>,
    pub files: Vec<DiffFile>,
    pub omitted_files: u32,
    pub unstaged: u32,
    pub untracked: u32,
    /// The commit shown, when one commit is compared with its parent.
    pub commit: Option<RepositoryCommit>,
}

impl RepositoryDiff {
    pub fn unread(
        repository_id: &str,
        state: &'static str,
        message: impl Into<String>,
        checked_at: i64,
    ) -> Self {
        Self {
            repository_id: repository_id.to_owned(),
            source: "upstream",
            state,
            message: Some(message.into()),
            checked_at,
            base: None,
            base_hash: None,
            fetched_at: None,
            files: Vec::new(),
            omitted_files: 0,
            unstaged: 0,
            untracked: 0,
            commit: None,
        }
    }

    /// A comparison that can be made, before its files are read.
    fn found(repository_id: &str, checked_at: i64, base: String, base_hash: String) -> Self {
        Self {
            state: "ok",
            message: None,
            base: Some(base),
            base_hash: Some(base_hash),
            ..Self::unread(repository_id, "ok", "", checked_at)
        }
    }
}

// ---- Running Git ------------------------------------------------------------------

type GitError = RunError;

fn git(cwd: &Path, args: &[&str], max_output: usize) -> Result<String, GitError> {
    let mut all = vec![
        "--no-pager",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.quotepath=off",
        "-c",
        "color.ui=false",
        // Checking a commit's signature would start gpg.
        "-c",
        "log.showSignature=false",
    ];
    all.extend_from_slice(args);
    process::run(
        "git",
        &all,
        cwd,
        &[("GIT_OPTIONAL_LOCKS", "0"), ("GIT_TERMINAL_PROMPT", "0"), ("LC_ALL", "C")],
        TIMEOUT,
        max_output,
    )
}

fn git_or_none(cwd: &Path, args: &[&str]) -> Option<String> {
    git(cwd, args, MAX_OUTPUT).ok()
}

/// The installed Git's version, such as "2.56.1", or `None` when there is no Git.
pub fn git_version() -> Option<String> {
    let output = git(&std::env::temp_dir(), &["--version"], 4096).ok()?;
    Some(output.split_whitespace().find(|w| w.chars().next().is_some_and(|c| c.is_ascii_digit()))?.to_owned())
}

/// A remote address without any user name or password written into it.
pub fn without_credentials(url: &str) -> String {
    // scheme://user:password@host/... ; scp-like addresses (git@host:owner/repo) have none.
    let Some(scheme_end) = url.find("://") else { return url.to_owned() };
    let rest = &url[scheme_end + 3..];
    let authority_end = rest.find('/').unwrap_or(rest.len());
    match rest[..authority_end].rfind('@') {
        Some(at) => format!("{}{}", &url[..scheme_end + 3], &rest[at + 1..]),
        None => url.to_owned(),
    }
}

// ---- Status -----------------------------------------------------------------------

#[derive(Debug, Default, PartialEq, Eq)]
pub struct ParsedStatus {
    pub branch: Option<String>,
    pub oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub changes: Changes,
}

/// Parses `git status --porcelain=v2 --branch -z`.
pub fn parse_status(output: &str) -> ParsedStatus {
    let mut result = ParsedStatus::default();
    let mut parts = output.split('\0');
    while let Some(line) = parts.next() {
        if let Some(head) = line.strip_prefix("# branch.head ") {
            result.branch = (head != "(detached)").then(|| head.to_owned());
        } else if let Some(oid) = line.strip_prefix("# branch.oid ") {
            result.oid = (oid != "(initial)").then(|| oid.to_owned());
        } else if let Some(upstream) = line.strip_prefix("# branch.upstream ") {
            result.upstream = Some(upstream.to_owned());
        } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
            let mut words = ab.split(' ');
            if let (Some(a), Some(b)) = (words.next(), words.next()) {
                result.ahead = a.trim_start_matches('+').parse().unwrap_or(0);
                result.behind = b.trim_start_matches('-').parse().unwrap_or(0);
            }
        } else if line.starts_with("1 ") || line.starts_with("2 ") {
            let xy = line.as_bytes().get(2..4).unwrap_or(b"..");
            if xy[0] != b'.' {
                result.changes.staged += 1;
            }
            if xy[1] != b'.' {
                result.changes.unstaged += 1;
            }
            // A rename or copy is followed by the path it came from, as its own field.
            if line.starts_with("2 ") {
                parts.next();
            }
        } else if line.starts_with("u ") {
            result.changes.conflicted += 1;
        } else if line.starts_with("? ") {
            result.changes.untracked += 1;
        }
    }
    result
}

fn log_format() -> String {
    format!("--format={RECORD}%H{FIELD}%P{FIELD}%an{FIELD}%ct{FIELD}%s{FIELD}%b{FIELD}")
}

/// Parses `git log` written with [`log_format`] and `--numstat`.
pub fn parse_log(output: &str) -> Vec<RepositoryCommit> {
    output
        .split(RECORD)
        .filter(|record| !record.trim().is_empty())
        .map(|record| {
            let fields: Vec<&str> = record.split(FIELD).collect();
            let field = |i: usize| fields.get(i).copied().unwrap_or("");
            let (mut files_changed, mut insertions, mut deletions) = (0, 0, 0);
            for line in field(6).lines() {
                let mut cols = line.split('\t');
                let (Some(added), Some(removed), Some(_)) = (cols.next(), cols.next(), cols.next()) else {
                    continue;
                };
                let number = |t: &str| if t == "-" { Some(0) } else { t.parse::<u32>().ok() };
                let (Some(a), Some(r)) = (number(added), number(removed)) else { continue };
                files_changed += 1;
                insertions += a;
                deletions += r;
            }
            let hash = field(0).trim().to_owned();
            RepositoryCommit {
                short_hash: hash.chars().take(7).collect(),
                parents: field(1).split(' ').filter(|p| !p.is_empty()).map(str::to_owned).collect(),
                subject: field(4).to_owned(),
                body: field(5).trim().to_owned(),
                author: field(2).to_owned(),
                committed_at: field(3).trim().parse::<i64>().unwrap_or(0) * 1000,
                files_changed,
                insertions,
                deletions,
                hash,
            }
        })
        .collect()
}

/// What Git says about the folder at `path`. Never fails for a problem with the folder; the
/// answer's `state` says what was found.
pub fn read_repository(repository_id: &str, path: &str, now: i64) -> RepositoryStatus {
    let unread = |state, message: &str| RepositoryStatus::unread(repository_id, state, message, now);
    let folder = path.trim();
    if folder.is_empty() || folder.contains('\0') || !Path::new(folder).is_absolute() {
        return unread(
            "missing",
            "The folder must be a full path, such as C:\\work\\atlas or /home/me/atlas.",
        );
    }
    let folder = Path::new(folder);
    match std::fs::metadata(folder) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => return unread("missing", "That path is a file, not a folder."),
        Err(_) => return unread("missing", "There is no folder at that path on this computer."),
    }

    let root = match git(folder, &["rev-parse", "--show-toplevel"], MAX_OUTPUT) {
        Ok(out) => out.trim().to_owned(),
        Err(GitError::Missing) => {
            return unread("git_missing", "Git is not installed on this computer, or is not on the PATH.")
        }
        Err(GitError::Failed(text)) => {
            let lower = text.to_lowercase();
            if lower.contains("dubious ownership") || lower.contains("safe.directory") {
                return unread(
                    "unsafe",
                    "Git will not read this folder because it belongs to another user. Git’s safe.directory setting controls this; Prodometer does not change it.",
                );
            }
            if lower.contains("not a git repository") {
                return unread("not_repository", "This folder is not inside a Git repository.");
            }
            return unread("error", &text);
        }
        Err(GitError::TooLarge) => return unread("error", "Git's answer was too large."),
    };

    let global = match working_tree_overrides(folder) {
        Ok(global) => global,
        Err((state, message)) => return unread(state, &message),
    };
    let status = match status_output(folder, &global, true) {
        Ok(out) => parse_status(&out),
        Err(GitError::Failed(text)) => return unread("error", &text),
        Err(_) => return unread("error", "Git could not report the folder's changes."),
    };
    let count = format!("-n{RECENT_COMMITS}");
    let format = log_format();
    // An empty repository has no commits, and `log` fails for that.
    let log = git_or_none(
        folder,
        &[
            "log",
            "HEAD",
            &count,
            "--topo-order",
            "--numstat",
            "--diff-merges=first-parent",
            "--no-renames",
            &format,
        ],
    );
    let remote = git_or_none(folder, &["config", "--get", "remote.origin.url"]);
    let origin_head =
        git_or_none(folder, &["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);

    RepositoryStatus {
        repository_id: repository_id.to_owned(),
        state: "ok",
        message: None,
        checked_at: now,
        root: Some(root),
        branch: status.branch,
        head_hash: status.oid,
        upstream: status.upstream.map(|name| Upstream { name, ahead: status.ahead, behind: status.behind }),
        changes: Some(status.changes),
        recent_commits: log.as_deref().map(parse_log).unwrap_or_default(),
        remote_url: remote.map(|r| without_credentials(r.trim())).filter(|r| !r.is_empty()),
        default_branch: origin_head
            .map(|h| h.trim().trim_start_matches("origin/").to_owned())
            .filter(|h| !h.is_empty()),
    }
}

// ---- What a diff compares ----------------------------------------------------------

/// What a diff compares.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DiffSource {
    /// The branch and its staged changes against the upstream as Git last fetched it: the
    /// index against `@{upstream}`.
    Upstream,
    /// Everything not committed yet, against the last commit: the working tree, staged or
    /// not, and new files Git does not track.
    Uncommitted,
    /// The branch's own commits: `HEAD` against where it left the default branch.
    Branch,
    /// One commit against its first parent. The text is a full or abbreviated hash.
    Commit(String),
}

impl DiffSource {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Upstream => "upstream",
            Self::Uncommitted => "uncommitted",
            Self::Branch => "branch",
            Self::Commit(_) => "commit",
        }
    }

    /// Reads `source` (and, for a commit, its hash). `None` for anything else.
    pub fn parse(source: &str, commit: Option<&str>) -> Option<Self> {
        match source {
            "upstream" => Some(Self::Upstream),
            "uncommitted" => Some(Self::Uncommitted),
            "branch" => Some(Self::Branch),
            "commit" => {
                let sha = commit?.trim().to_ascii_lowercase();
                is_hash(&sha, 7).then_some(Self::Commit(sha))
            }
            _ => None,
        }
    }
}

/// How a diff is drawn, as far as Git is concerned.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DiffOptions {
    /// Leave out changes that only add, remove or change spaces and tabs.
    pub ignore_whitespace: bool,
}

/// Hexadecimal, `min` to 64 characters: a commit hash or an abbreviation of one.
fn is_hash(text: &str, min: usize) -> bool {
    (min..=64).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_hexdigit())
}

const DIFF_CONFIG: [&str; 6] =
    ["-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "-c", "diff.relative=false"];
const DIFF_FLAGS: [&str; 7] = [
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--find-renames",
    "--unified=3",
    "--src-prefix=a/",
    "--dst-prefix=b/",
];

/// The Git arguments for a diff: `global` options first (such as `-c` settings), then the
/// subcommand in `command`, the built-in-diff-only flags, and the revisions to compare.
pub fn diff_arguments(
    global: &[String],
    command: &[&str],
    revisions: &[&str],
    options: DiffOptions,
) -> Vec<String> {
    let mut args: Vec<String> = global.to_vec();
    args.extend(DIFF_CONFIG.iter().map(|s| (*s).to_owned()));
    args.extend(command.iter().map(|s| (*s).to_owned()));
    args.extend(DIFF_FLAGS.iter().map(|s| (*s).to_owned()));
    if options.ignore_whitespace {
        args.push("--ignore-all-space".into());
    }
    args.extend(revisions.iter().map(|s| (*s).to_owned()));
    args.push("--".into());
    args
}

/// `-c` settings that switch off every filter driver the repository's configuration names,
/// so reading the working tree cannot start a clean filter (`git lfs`, or anything else).
/// `None` when a driver's name cannot be written as a `-c` setting, so it cannot be turned off.
pub fn filter_overrides(config_names: &str) -> Option<Vec<String>> {
    let mut drivers = std::collections::BTreeSet::new();
    for name in config_names.split(['\0', '\n']).map(str::trim).filter(|n| !n.is_empty()) {
        let Some(rest) = name.strip_prefix("filter.") else { continue };
        if let Some((driver, _key)) = rest.rsplit_once('.') {
            drivers.insert(driver.to_owned());
        }
    }
    let mut args = Vec::new();
    for driver in drivers {
        if driver.contains('=') {
            return None;
        }
        for setting in ["clean=", "smudge=", "process=", "required=false"] {
            args.push("-c".to_owned());
            args.push(format!("filter.{driver}.{setting}"));
        }
    }
    Some(args)
}

/// Undoes Git's quoting of an unusual path ("a\tb" with C-style escapes).
pub fn unquote_path(text: &str) -> String {
    let Some(body) = text.strip_prefix('"').and_then(|t| t.strip_suffix('"')) else { return text.to_owned() };
    let mut bytes = Vec::new();
    let chars: Vec<char> = body.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch != '\\' {
            let mut buf = [0u8; 4];
            bytes.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
            i += 1;
            continue;
        }
        let next = chars.get(i + 1).copied().unwrap_or('\\');
        if next.is_digit(8) {
            let octal: String = chars[i + 1..(i + 4).min(chars.len())].iter().collect();
            bytes.push(u8::from_str_radix(&octal, 8).unwrap_or(b'?'));
            i += 4;
        } else {
            bytes.push(match next {
                'n' => 10,
                't' => 9,
                'r' => 13,
                'a' => 7,
                'b' => 8,
                'f' => 12,
                'v' => 11,
                other => other as u8,
            });
            i += 2;
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn side_path(text: &str) -> Option<String> {
    let path = unquote_path(text.strip_suffix('\t').unwrap_or(text));
    if path == "/dev/null" {
        return None;
    }
    Some(path.strip_prefix("a/").or_else(|| path.strip_prefix("b/")).unwrap_or(&path).to_owned())
}

pub struct DiffLimits {
    pub max_files: usize,
    pub max_lines: usize,
    pub max_file_lines: usize,
}

impl Default for DiffLimits {
    fn default() -> Self {
        Self { max_files: MAX_DIFF_FILES, max_lines: MAX_DIFF_LINES, max_file_lines: MAX_FILE_LINES }
    }
}

/// Parses a unified diff into files, hunks and lines, counting every line but keeping at
/// most the limits.
pub fn parse_diff(output: &str, limits: &DiffLimits) -> (Vec<DiffFile>, u32) {
    struct Building {
        path: Option<String>,
        old_path: Option<String>,
        change: &'static str,
        binary: bool,
        insertions: u32,
        deletions: u32,
        hunks: Vec<DiffHunk>,
        truncated: bool,
        shown: usize,
        in_hunk: bool,
    }
    let mut files = Vec::new();
    let mut omitted = 0u32;
    let mut kept = 0usize;
    let mut file: Option<Building> = None;
    let (mut old_line, mut new_line) = (0u32, 0u32);

    let finish = |file: Option<Building>, files: &mut Vec<DiffFile>, omitted: &mut u32| {
        let Some(f) = file else { return };
        let path = f.path.clone().or_else(|| f.old_path.clone()).unwrap_or_default();
        let old_path = f.old_path.filter(|o| *o != path);
        if files.len() < limits.max_files {
            files.push(DiffFile {
                path,
                old_path,
                change: f.change,
                binary: f.binary,
                insertions: f.insertions,
                deletions: f.deletions,
                hunks: f.hunks,
                truncated: f.truncated,
            });
        } else {
            *omitted += 1;
        }
    };

    for raw in output.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if let Some(rest) = line.strip_prefix("diff --git ") {
            finish(file.take(), &mut files, &mut omitted);
            // "a/P b/P" for a file that kept its name; renames are read from their own lines.
            let guessed = if rest.len() % 2 == 1 && rest.is_char_boundary(rest.len() / 2) {
                let half = rest.len() / 2;
                let (left, right) = (&rest[..half], &rest[half + 1..]);
                let strip = |t: &str, p: &str| t.trim_start_matches('"').strip_prefix(p).map(str::to_owned);
                match (strip(left, "a/"), strip(right, "b/")) {
                    (Some(l), Some(r)) if l == r => {
                        let unq = unquote_path(right);
                        Some(unq.strip_prefix("b/").unwrap_or(&unq).to_owned())
                    }
                    _ => None,
                }
            } else {
                None
            };
            file = Some(Building {
                path: guessed.clone(),
                old_path: guessed,
                change: "modified",
                binary: false,
                insertions: 0,
                deletions: 0,
                hunks: Vec::new(),
                truncated: false,
                shown: 0,
                in_hunk: false,
            });
            continue;
        }
        let Some(f) = file.as_mut() else { continue };
        if !f.in_hunk {
            if line.starts_with("new file mode") {
                f.change = "added";
            } else if line.starts_with("deleted file mode") {
                f.change = "removed";
            } else if let Some(p) = line.strip_prefix("rename from ") {
                f.old_path = Some(unquote_path(p));
                f.change = "renamed";
            } else if let Some(p) = line.strip_prefix("rename to ") {
                f.path = Some(unquote_path(p));
                f.change = "renamed";
            } else if line.starts_with("Binary files ") || line == "GIT binary patch" {
                f.binary = true;
            } else if let Some(p) = line.strip_prefix("--- ") {
                if let Some(p) = side_path(p) {
                    f.old_path = Some(p);
                }
            } else if let Some(p) = line.strip_prefix("+++ ") {
                f.path = side_path(p).or_else(|| f.old_path.clone());
            }
        }
        if let Some(header) = parse_hunk_header(line) {
            old_line = header.0;
            new_line = header.1;
            f.in_hunk = true;
            if !f.truncated {
                f.hunks.push(DiffHunk { header: line.to_owned(), lines: Vec::new() });
            }
            continue;
        }
        if !f.in_hunk {
            continue;
        }
        let entry = if let Some(text) = line.strip_prefix('+') {
            f.insertions += 1;
            new_line += 1;
            DiffLine { kind: "added", text: text.to_owned(), old_line: None, new_line: Some(new_line - 1) }
        } else if let Some(text) = line.strip_prefix('-') {
            f.deletions += 1;
            old_line += 1;
            DiffLine { kind: "removed", text: text.to_owned(), old_line: Some(old_line - 1), new_line: None }
        } else if let Some(text) = line.strip_prefix(' ') {
            old_line += 1;
            new_line += 1;
            DiffLine {
                kind: "context",
                text: text.to_owned(),
                old_line: Some(old_line - 1),
                new_line: Some(new_line - 1),
            }
        } else {
            continue;
        };
        if f.shown >= limits.max_file_lines || kept >= limits.max_lines {
            f.truncated = true;
            continue;
        }
        if let Some(hunk) = f.hunks.last_mut() {
            hunk.lines.push(entry);
            f.shown += 1;
            kept += 1;
        }
    }
    finish(file.take(), &mut files, &mut omitted);
    (files, omitted)
}

fn parse_hunk_header(line: &str) -> Option<(u32, u32)> {
    let rest = line.strip_prefix("@@ -")?;
    let (old, rest) = rest.split_once(" +")?;
    let (new, _) = rest.split_once(" @@")?;
    let start = |t: &str| t.split(',').next()?.parse::<u32>().ok();
    Some((start(old)?, start(new)?))
}

/// The `-c` settings that switch off the repository's filter drivers, read from its config.
/// `Err` with the reason when they cannot all be switched off.
fn working_tree_overrides(root: &Path) -> Result<Vec<String>, (&'static str, String)> {
    let names = match git(root, &["config", "-z", "--name-only", "--get-regexp", r"^filter\."], MAX_OUTPUT) {
        Ok(out) => out,
        Err(GitError::Missing) => return Err(("git_missing", GIT_MISSING.into())),
        // Git exits with 1 when nothing matches.
        Err(_) => String::new(),
    };
    filter_overrides(&names).ok_or_else(|| {
        (
            "error",
            "This repository's configuration names a filter Prodometer cannot switch off, so it does not read the working tree. Use Git in a terminal.".into(),
        )
    })
}

/// `git status` with the filter drivers switched off: comparing a file Git is unsure of
/// would otherwise run its clean filter.
fn status_output(root: &Path, global: &[String], with_branch: bool) -> Result<String, GitError> {
    let mut args = strs(global);
    args.extend(["status", "--porcelain=v2", "-z", "--untracked-files=normal"]);
    if with_branch {
        args.push("--branch");
    }
    git(root, &args, MAX_OUTPUT)
}

fn strs(args: &[String]) -> Vec<&str> {
    args.iter().map(String::as_str).collect()
}

const GIT_MISSING: &str = "Git is not installed on this computer, or is not on the PATH.";

/// The repository at `root` compared as `source` says. Never fails for a problem with the
/// repository; `state` says what was found.
pub fn read_diff(
    repository_id: &str,
    root: &Path,
    now: i64,
    source: &DiffSource,
    options: DiffOptions,
) -> RepositoryDiff {
    let mut answer = match source {
        DiffSource::Upstream => read_upstream_diff(repository_id, root, now, options),
        DiffSource::Uncommitted => read_uncommitted_diff(repository_id, root, now, options),
        DiffSource::Branch => read_branch_diff(repository_id, root, now, options),
        DiffSource::Commit(sha) => read_commit_diff(repository_id, root, now, sha, options),
    };
    answer.source = source.as_str();
    answer
}

/// Runs the diff and puts its files in `answer`, or says why it could not.
fn fill_from_patch(answer: &mut RepositoryDiff, root: &Path, args: &[String], terminal_hint: &str) {
    match git(root, &strs(args), MAX_DIFF_BYTES) {
        Ok(patch) => {
            let (files, omitted) = parse_diff(&patch, &DiffLimits::default());
            answer.files = files;
            answer.omitted_files = omitted;
        }
        Err(GitError::TooLarge) => {
            answer.state = "too_large";
            answer.message = Some(format!(
                "The changes are larger than {} MB of text, so they are not shown here. Use {terminal_hint} in a terminal.",
                MAX_DIFF_BYTES / (1024 * 1024)
            ));
        }
        Err(GitError::Missing) => {
            answer.state = "git_missing";
            answer.message = Some(GIT_MISSING.into());
        }
        Err(GitError::Failed(text)) => {
            answer.state = "error";
            answer.message = Some(text);
        }
    }
}

/// The commit a name points to, as a full hash, if there is one.
fn commit_of(root: &Path, name: &str) -> Option<String> {
    let spec = format!("{name}^{{commit}}");
    // `name` is a fixed name or checked hexadecimal, never something that reads as an option.
    git_or_none(root, &["rev-parse", "--verify", "--quiet", &spec])
        .map(|h| h.trim().to_owned())
        .filter(|h| is_hash(h, 40))
}

/// The full hash of `sha` (full or abbreviated) when the repository has that commit.
pub fn resolve_commit(root: &Path, sha: &str) -> Option<String> {
    let sha = sha.trim().to_ascii_lowercase();
    if !is_hash(&sha, 7) {
        return None;
    }
    commit_of(root, &sha)
}

/// One commit's details, read the way the history graph reads them.
pub fn read_commit(root: &Path, full_hash: &str) -> Option<RepositoryCommit> {
    let format = log_format();
    let out = git_or_none(
        root,
        &["log", "-1", "--numstat", "--diff-merges=first-parent", "--no-renames", &format, full_hash, "--"],
    )?;
    parse_log(&out).into_iter().next()
}

fn changes_counts(root: &Path, global: &[String]) -> Changes {
    status_output(root, global, false).ok().map(|s| parse_status(&s).changes).unwrap_or_default()
}

fn read_upstream_diff(repository_id: &str, root: &Path, now: i64, options: DiffOptions) -> RepositoryDiff {
    let unread = |state, message: &str| RepositoryDiff::unread(repository_id, state, message, now);
    let base = match git(root, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], MAX_OUTPUT) {
        Ok(out) => out.trim().to_owned(),
        Err(GitError::Missing) => return unread("git_missing", GIT_MISSING),
        Err(_) => {
            return unread(
                "no_upstream",
                "This branch does not track a branch on the remote, so there is nothing to compare it with. Push it once, or set its upstream with git branch -u.",
            )
        }
    };
    let Some(base_hash) = commit_of(root, "@{upstream}") else {
        let mut answer = unread("error", "Git did not give a commit for the upstream branch.");
        answer.base = Some(base);
        return answer;
    };

    // The last fetch, from FETCH_HEAD's time. A clone never fetched again has none.
    let fetched_at = git_or_none(root, &["rev-parse", "--git-path", "FETCH_HEAD"])
        .and_then(|p| std::fs::metadata(root.join(p.trim())).ok())
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);
    let status = working_tree_overrides(root).map(|global| changes_counts(root, &global)).unwrap_or_default();

    let mut answer = RepositoryDiff::found(repository_id, now, base.clone(), base_hash.clone());
    answer.fetched_at = fetched_at;
    answer.unstaged = status.unstaged;
    answer.untracked = status.untracked;
    let args = diff_arguments(&[], &["diff", "--cached"], &[&base_hash], options);
    fill_from_patch(&mut answer, root, &args, &format!("git diff --cached {base}"));
    answer
}

fn read_uncommitted_diff(repository_id: &str, root: &Path, now: i64, options: DiffOptions) -> RepositoryDiff {
    let unread = |state, message: &str| RepositoryDiff::unread(repository_id, state, message, now);
    // Comparing the working tree would run any clean filter the repository names; each one
    // is switched off for this read.
    let global = match working_tree_overrides(root) {
        Ok(global) => global,
        Err((state, message)) => return unread(state, &message),
    };
    // Before the first commit there is nothing to compare with but the empty tree.
    let (base, base_hash) = match commit_of(root, "HEAD") {
        Some(hash) => ("HEAD".to_owned(), hash),
        None => match git(root, &["hash-object", "-t", "tree", "--stdin"], MAX_OUTPUT) {
            Ok(tree) => ("an empty repository".to_owned(), tree.trim().to_owned()),
            Err(_) => return unread("error", "Git did not give the last commit to compare with."),
        },
    };

    let status = changes_counts(root, &global);
    let mut answer = RepositoryDiff::found(repository_id, now, base, base_hash.clone());
    answer.unstaged = status.unstaged;
    answer.untracked = status.untracked;
    let args = diff_arguments(&global, &["diff"], &[&base_hash], options);
    fill_from_patch(&mut answer, root, &args, "git diff HEAD");
    if answer.state != "ok" {
        return answer;
    }

    // New files Git does not track are not part of any diff; they are read here, as text.
    if let Ok(list) = git(root, &["ls-files", "--others", "--exclude-standard", "-z"], MAX_OUTPUT) {
        let limits = DiffLimits::default();
        let mut kept: usize =
            answer.files.iter().map(|f| f.hunks.iter().map(|h| h.lines.len()).sum::<usize>()).sum();
        for path in list.split('\0').filter(|p| !p.is_empty() && !p.ends_with('/')) {
            if answer.files.len() >= limits.max_files {
                answer.omitted_files += 1;
                continue;
            }
            if let Some(file) = untracked_file(root, path, &limits, &mut kept) {
                answer.files.push(file);
            }
        }
    }
    answer
}

/// Untracked files are read up to this size; the rest is left out.
const MAX_UNTRACKED_BYTES: u64 = 1024 * 1024;

/// A new file as a diff that adds every line. `None` when it is not a file inside `root`.
fn untracked_file(root: &Path, relative: &str, limits: &DiffLimits, kept: &mut usize) -> Option<DiffFile> {
    use std::io::Read;
    if relative.split('/').any(|s| s.is_empty() || s == "." || s == "..") || Path::new(relative).is_absolute()
    {
        return None;
    }
    let full = relative.split('/').fold(root.to_path_buf(), |p, s| p.join(s));
    let meta = std::fs::symlink_metadata(&full).ok()?;
    let mut file = DiffFile {
        path: relative.to_owned(),
        old_path: None,
        change: "added",
        binary: false,
        insertions: 0,
        deletions: 0,
        hunks: Vec::new(),
        truncated: false,
    };
    let bytes = if meta.file_type().is_symlink() {
        // Git keeps a link as the path it points to; so is it shown. The link is not followed.
        std::fs::read_link(&full).ok()?.to_string_lossy().into_owned().into_bytes()
    } else if meta.is_file() {
        let real = std::fs::canonicalize(&full).ok()?;
        if !real.starts_with(root) {
            return None;
        }
        let mut buffer = Vec::new();
        std::fs::File::open(&real).ok()?.take(MAX_UNTRACKED_BYTES).read_to_end(&mut buffer).ok()?;
        file.truncated = meta.len() > MAX_UNTRACKED_BYTES;
        buffer
    } else {
        return None;
    };
    if bytes[..bytes.len().min(8000)].contains(&0) {
        file.binary = true;
        file.truncated = false;
        return Some(file);
    }
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let mut hunk = DiffHunk { header: format!("@@ -0,0 +1,{} @@", lines.len()), lines: Vec::new() };
    for (i, line) in lines.iter().enumerate() {
        file.insertions += 1;
        if hunk.lines.len() >= limits.max_file_lines || *kept >= limits.max_lines {
            file.truncated = true;
            continue;
        }
        let line = line.strip_suffix('\n').unwrap_or(line);
        let line = line.strip_suffix('\r').unwrap_or(line);
        hunk.lines.push(DiffLine {
            kind: "added",
            text: line.to_owned(),
            old_line: None,
            new_line: Some(i as u32 + 1),
        });
        *kept += 1;
    }
    if !lines.is_empty() {
        file.hunks.push(hunk);
    }
    Some(file)
}

/// The branch the work started from: where `origin/HEAD` points, else the usual names.
fn default_branch(root: &Path) -> Option<(String, String)> {
    let mut names = Vec::new();
    if let Some(head) = git_or_none(root, &["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"])
    {
        names.push(head.trim().to_owned());
    }
    names.extend(["origin/main", "origin/master", "main", "master"].map(str::to_owned));
    names
        .into_iter()
        .filter(|n| !n.is_empty() && !n.starts_with('-'))
        .find_map(|name| commit_of(root, &name).map(|hash| (name, hash)))
}

fn read_branch_diff(repository_id: &str, root: &Path, now: i64, options: DiffOptions) -> RepositoryDiff {
    let unread = |state, message: &str| RepositoryDiff::unread(repository_id, state, message, now);
    let Some(head) = commit_of(root, "HEAD") else {
        return match git(root, &["--version"], 4096) {
            Err(GitError::Missing) => unread("git_missing", GIT_MISSING),
            _ => unread("no_commits", "This repository has no commits yet."),
        };
    };
    let Some((name, tip)) = default_branch(root) else {
        return unread(
            "no_base",
            "Git knows no default branch here (no origin/HEAD, main or master), so there is nothing to compare the branch with.",
        );
    };
    let Some(fork) = git_or_none(root, &["merge-base", &head, &tip])
        .map(|h| h.trim().to_owned())
        .filter(|h| is_hash(h, 40))
    else {
        return unread(
            "no_base",
            &format!("This branch shares no history with {name}, so there is nothing to compare."),
        );
    };
    let mut answer = RepositoryDiff::found(repository_id, now, name, fork.clone());
    let args = diff_arguments(&[], &["diff"], &[&fork, &head], options);
    fill_from_patch(&mut answer, root, &args, &format!("git diff {fork} HEAD"));
    answer
}

fn read_commit_diff(
    repository_id: &str,
    root: &Path,
    now: i64,
    sha: &str,
    options: DiffOptions,
) -> RepositoryDiff {
    let unread = |state, message: &str| RepositoryDiff::unread(repository_id, state, message, now);
    let Some(full) = resolve_commit(root, sha) else {
        return match git(root, &["--version"], 4096) {
            Err(GitError::Missing) => unread("git_missing", GIT_MISSING),
            _ => unread(
                "no_commit",
                &format!("This repository has no commit {sha}. It may not have been fetched yet."),
            ),
        };
    };
    let commit = read_commit(root, &full);
    let base_hash = commit.as_ref().and_then(|c| c.parents.first().cloned());
    let mut answer = RepositoryDiff::found(
        repository_id,
        now,
        base_hash.as_deref().map_or_else(|| "nothing (the first commit)".to_owned(), |p| p[..7].to_owned()),
        base_hash.clone().unwrap_or_default(),
    );
    answer.base_hash = base_hash;
    answer.commit = commit;
    // A merge is shown against its first parent: what the merge brought in.
    let args = diff_arguments(&[], &["show", "--format=", "--diff-merges=first-parent"], &[&full], options);
    fill_from_patch(&mut answer, root, &args, &format!("git show {}", &full[..12]));
    answer
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn run(cwd: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .args(args)
            .current_dir(cwd)
            .env("GIT_AUTHOR_NAME", "Test Author")
            .env("GIT_AUTHOR_EMAIL", "author@example.com")
            .env("GIT_COMMITTER_NAME", "Test Author")
            .env("GIT_COMMITTER_EMAIL", "author@example.com")
            .output()
            .unwrap();
        assert!(ok.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&ok.stderr));
    }

    #[test]
    fn status_counts_each_kind_of_change() {
        let output =
            "# branch.oid abc\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -1\0\
                      1 M. N... 100644 100644 100644 a b staged.txt\0\
                      1 .M N... 100644 100644 100644 a b both.txt\0\
                      2 R. N... 100644 100644 100644 a b R100 new.txt\0old.txt\0\
                      u UU N... 1 2 3 4 a b c conflict.txt\0? new-file.txt\0";
        let status = parse_status(output);
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.upstream.as_deref(), Some("origin/main"));
        assert_eq!((status.ahead, status.behind), (2, 1));
        assert_eq!(status.changes, Changes { staged: 2, unstaged: 1, untracked: 1, conflicted: 1 });
    }

    #[test]
    fn credentials_are_removed_from_remote_addresses() {
        assert_eq!(without_credentials("https://me:secret@github.com/o/r.git"), "https://github.com/o/r.git");
        assert_eq!(without_credentials("git@github.com:o/r.git"), "git@github.com:o/r.git");
        assert_eq!(without_credentials("https://github.com/o/r"), "https://github.com/o/r");
    }

    #[test]
    fn a_diff_is_parsed_into_files_hunks_and_lines() {
        let patch = "diff --git a/src/a.txt b/src/a.txt\nindex 1..2 100644\n--- a/src/a.txt\n+++ b/src/a.txt\n\
                     @@ -1,2 +1,2 @@\n keep\n-old\n+new\n\
                     diff --git a/old.md b/new.md\nsimilarity index 90%\nrename from old.md\nrename to new.md\n\
                     diff --git a/img.png b/img.png\nnew file mode 100644\nBinary files /dev/null and b/img.png differ\n";
        let (files, omitted) = parse_diff(patch, &DiffLimits::default());
        assert_eq!(omitted, 0);
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].path, "src/a.txt");
        assert_eq!((files[0].insertions, files[0].deletions), (1, 1));
        assert_eq!(
            files[0].hunks[0].lines[1],
            DiffLine { kind: "removed", text: "old".into(), old_line: Some(2), new_line: None }
        );
        assert_eq!(files[0].hunks[0].lines[2].new_line, Some(2));
        assert_eq!(
            (files[1].change, files[1].path.as_str(), files[1].old_path.as_deref()),
            ("renamed", "new.md", Some("old.md"))
        );
        assert!(files[2].binary);
        assert_eq!(files[2].change, "added");

        let (cut, _) = parse_diff(patch, &DiffLimits { max_files: 1, max_lines: 1, max_file_lines: 1 });
        assert_eq!(cut.len(), 1);
        assert!(cut[0].truncated);
        assert_eq!(cut[0].deletions, 1, "counts stay complete");
    }

    #[test]
    fn a_real_repository_is_read_without_being_changed() {
        if git_version().is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        run(root, &["init", "-q", "-b", "main"]);
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        run(root, &["add", "a.txt"]);
        run(root, &["commit", "-q", "-m", "First", "-m", "Body text"]);
        std::fs::write(root.join("a.txt"), "two\n").unwrap();
        std::fs::write(root.join("b.txt"), "new\n").unwrap();

        let status = read_repository("repo-1", root.to_str().unwrap(), 5);
        assert_eq!(status.state, "ok", "{:?}", status.message);
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.changes, Some(Changes { staged: 0, unstaged: 1, untracked: 1, conflicted: 0 }));
        assert_eq!(status.recent_commits.len(), 1);
        assert_eq!(status.recent_commits[0].subject, "First");
        assert_eq!(status.recent_commits[0].body, "Body text");
        assert_eq!(status.recent_commits[0].insertions, 1);

        let diff = read_diff("repo-1", root, 5, &DiffSource::Upstream, DiffOptions::default());
        assert_eq!(diff.state, "no_upstream");
        assert_eq!(diff.source, "upstream");

        let plain = tempfile::tempdir().unwrap();
        assert_eq!(read_repository("r", plain.path().to_str().unwrap(), 5).state, "not_repository");
        assert_eq!(read_repository("r", "/no/such/folder/anywhere", 5).state, "missing");
        assert_eq!(read_repository("r", "relative/path", 5).state, "missing");
    }

    #[test]
    fn diff_sources_are_read_from_their_names() {
        assert_eq!(DiffSource::parse("branch", None), Some(DiffSource::Branch));
        assert_eq!(
            DiffSource::parse("commit", Some(" ABCDEF1 ")),
            Some(DiffSource::Commit("abcdef1".into()))
        );
        assert_eq!(DiffSource::parse("commit", Some("abc")), None, "too short");
        assert_eq!(DiffSource::parse("commit", Some("--output=x")), None, "never an option");
        assert_eq!(DiffSource::parse("commit", None), None);
        assert_eq!(DiffSource::parse("everything", None), None);
    }

    #[test]
    fn every_filter_driver_is_switched_off() {
        let names = "filter.lfs.clean\0filter.lfs.smudge\0filter.lfs.required\0filter.my.tool.process\0";
        let args = filter_overrides(names).unwrap();
        assert!(args.contains(&"filter.lfs.clean=".to_owned()));
        assert!(args.contains(&"filter.lfs.required=false".to_owned()));
        assert!(args.contains(&"filter.my.tool.process=".to_owned()), "a driver name may contain dots");
        assert_eq!(args.len(), 2 * 4 * 2);
        assert_eq!(filter_overrides(""), Some(Vec::new()));
        assert_eq!(filter_overrides("filter.a=b.clean\0"), None, "cannot be written as -c");

        let built = diff_arguments(&args[..2], &["diff"], &["HEAD"], DiffOptions { ignore_whitespace: true });
        assert_eq!(built[..2], ["-c".to_owned(), "filter.lfs.clean=".to_owned()]);
        for safeguard in ["--no-ext-diff", "--no-textconv", "--ignore-all-space"] {
            assert!(built.iter().any(|a| a == safeguard), "{safeguard}");
        }
        assert_eq!(built.last().map(String::as_str), Some("--"));
    }

    #[test]
    fn each_source_compares_what_it_says() {
        if git_version().is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let root = &std::fs::canonicalize(dir.path()).unwrap();
        let opts = DiffOptions::default();
        run(root, &["init", "-q", "-b", "main"]);
        assert_eq!(read_diff("r", root, 1, &DiffSource::Branch, opts).state, "no_commits");
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        // Before the first commit, uncommitted work is compared with an empty repository.
        let first = read_diff("r", root, 1, &DiffSource::Uncommitted, opts);
        assert_eq!(first.state, "ok", "{:?}", first.message);
        assert_eq!(first.files.len(), 1);
        run(root, &["add", "a.txt"]);
        run(root, &["commit", "-q", "-m", "First"]);
        run(root, &["checkout", "-q", "-b", "work"]);
        std::fs::write(root.join("a.txt"), "one\ntwo\n").unwrap();
        // Committed in the same second as the index is written: Git is unsure of it until
        // it hashes it again, which is when a clean filter would run.
        std::fs::write(root.join("keep.txt"), "same\n").unwrap();
        run(root, &["add", "keep.txt"]);
        run(root, &["commit", "-q", "-am", "Second"]);

        // A filter named in the config must not run while the working tree is read.
        let marker = root.join("filter-ran");
        let command = format!("touch '{}'", marker.display());
        run(root, &["config", "filter.spy.clean", &command]);
        run(root, &["config", "filter.spy.required", "true"]);
        std::fs::write(root.join(".gitattributes"), "*.txt filter=spy\n").unwrap();
        std::fs::write(root.join("a.txt"), "one\ntwo\nthree\n").unwrap();
        std::fs::write(root.join("new.md"), "# New\r\nline\n").unwrap();
        std::fs::write(root.join("blob.bin"), [0u8, 1, 2]).unwrap();

        assert_eq!(read_repository("r", root.to_str().unwrap(), 1).state, "ok");
        assert!(!marker.exists(), "status ran the clean filter");
        let uncommitted = read_diff("r", root, 1, &DiffSource::Uncommitted, opts);
        assert_eq!(uncommitted.state, "ok", "{:?}", uncommitted.message);
        assert!(!marker.exists(), "the clean filter ran");
        let paths: Vec<&str> = uncommitted.files.iter().map(|f| f.path.as_str()).collect();
        assert!(
            paths.contains(&"a.txt") && paths.contains(&"new.md") && paths.contains(&"blob.bin"),
            "{paths:?}"
        );
        let new = uncommitted.files.iter().find(|f| f.path == "new.md").unwrap();
        assert_eq!((new.change, new.insertions), ("added", 2));
        assert_eq!(new.hunks[0].lines[0].text, "# New", "line endings are not shown");
        assert!(uncommitted.files.iter().find(|f| f.path == "blob.bin").unwrap().binary);
        assert_eq!(uncommitted.base.as_deref(), Some("HEAD"));

        let branch = read_diff("r", root, 1, &DiffSource::Branch, opts);
        assert_eq!(branch.state, "ok", "{:?}", branch.message);
        assert_eq!(branch.base.as_deref(), Some("main"));
        let a = branch.files.iter().find(|f| f.path == "a.txt").unwrap();
        assert_eq!((a.insertions, a.deletions), (1, 0), "committed work only");

        let head = commit_of(root, "HEAD").unwrap();
        let short = &head[..9];
        let commit = read_diff("r", root, 1, &DiffSource::Commit(short.to_owned()), opts);
        assert_eq!(commit.state, "ok", "{:?}", commit.message);
        assert_eq!(commit.commit.as_ref().map(|c| c.subject.as_str()), Some("Second"));
        assert_eq!(commit.files.iter().map(|f| f.insertions).sum::<u32>(), 2);
        assert_eq!(resolve_commit(root, short).as_deref(), Some(head.as_str()));
        assert_eq!(read_diff("r", root, 1, &DiffSource::Commit("1234567".into()), opts).state, "no_commit");

        // The first commit is compared with nothing.
        let root_commit = commit_of(root, "main").unwrap();
        let first_commit = read_diff("r", root, 1, &DiffSource::Commit(root_commit), opts);
        assert_eq!(first_commit.base_hash, None);
        assert_eq!(first_commit.files[0].change, "added");
    }
}
