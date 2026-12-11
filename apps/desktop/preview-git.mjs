// Reads linked repositories with Git for the browser preview.
//
// The browser cannot run programs, so while the Vite dev server runs this plugin reads a
// folder with the `git` executable on the page's behalf: the branch, its upstream, the
// latest commits and how many files have uncommitted changes. It is the preview's stand-in
// for the desktop app's Git integration (docs/architecture.md, Integrations), and follows
// the same rules:
//
//   * read-only subcommands only (rev-parse, status, log, config, symbolic-ref, diff, show,
//     merge-base, ls-files, hash-object without -w), never anything that stages, commits,
//     fetches, pushes or merges;
//   * run with an argument array, never a shell string;
//   * optional locks off (GIT_OPTIONAL_LOCKS=0), so reading never contends with the
//     person's own Git commands, and core.fsmonitor off, so a repository's own config
//     cannot make a read start another program;
//   * Git's own safe.directory check is left as it is: a folder owned by someone else is
//     reported, not read.
//
// Whatever reads the working tree switches off every filter driver the repository's config
// names, so no clean filter runs (see workingTreeOverrides). Diff drivers and text
// converters are switched off for every diff.
//
// Like the store (preview-store.mjs), it answers only requests addressed to this computer,
// from the page it serves, carrying the same custom header (x-prodometer-store: 1).

import { execFile } from 'node:child_process';
import { lstat, open, readlink, realpath, stat } from 'node:fs/promises';
import { isAbsolute, normalize, resolve as resolvePath, sep } from 'node:path';
import { repositoryRoot } from './preview-documents.mjs';
import { defaultDataDir, refusal } from './preview-store.mjs';

export const GIT_PATH = '/__prodometer/git';
export const DIFF_PATH = '/__prodometer/git-diff';

/** Commits read for the history graph, newest first. */
const RECENT_COMMITS = 30;
const TIMEOUT_MILLIS = 10_000;
const MAX_BODY = 16 * 1024;
const MAX_OUTPUT = 8 * 1024 * 1024;
const FIELD = '\x1f';
const RECORD = '\x1e';

/** Runs one read-only Git command in `cwd`. Resolves to its output, or rejects with stderr. */
function git(cwd, args, maxBuffer = MAX_OUTPUT) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      // log.showSignature off: checking a commit's signature would start gpg.
      ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', '-c', 'color.ui=false', '-c', 'log.showSignature=false', ...args],
      {
        cwd,
        timeout: TIMEOUT_MILLIS,
        maxBuffer,
        windowsHide: true,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
      },
      (error, stdout, stderr) => {
        if (error) {
          const failure = new Error((stderr || error.message).trim());
          failure.code = error.code;
          reject(failure);
        } else resolve(stdout);
      },
    );
  });
}

/** The same command, but null instead of a failure (for things a repository may lack). */
const gitOrNull = (cwd, args) => git(cwd, args).catch(() => null);

/** A remote address without any user name or password written into it. */
export function withoutCredentials(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
      return parsed.toString();
    }
    return url;
  } catch {
    // scp-like addresses (git@host:owner/repo.git) carry no password.
    return url;
  }
}

/** Parses `git status --porcelain=v2 --branch -z`. */
export function parseStatus(output) {
  const result = { branch: null, oid: null, upstream: null, ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
  const parts = output.split('\0');
  for (let i = 0; i < parts.length; i += 1) {
    const line = parts[i];
    if (line === '') continue;
    if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length);
      result.branch = head === '(detached)' ? null : head;
    } else if (line.startsWith('# branch.oid ')) {
      const oid = line.slice('# branch.oid '.length);
      result.oid = oid === '(initial)' ? null : oid;
    } else if (line.startsWith('# branch.upstream ')) {
      result.upstream = line.slice('# branch.upstream '.length);
    } else if (line.startsWith('# branch.ab ')) {
      const match = /^\+(\d+) -(\d+)$/.exec(line.slice('# branch.ab '.length));
      if (match) {
        result.ahead = Number(match[1]);
        result.behind = Number(match[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const xy = line.slice(2, 4);
      if (xy[0] !== '.') result.staged += 1;
      if (xy[1] !== '.') result.unstaged += 1;
      // A rename or copy is followed by the path it came from, as its own field.
      if (line.startsWith('2 ')) i += 1;
    } else if (line.startsWith('u ')) {
      result.conflicted += 1;
    } else if (line.startsWith('? ')) {
      result.untracked += 1;
    }
  }
  return result;
}

/** The `--format` argument parseLog reads: one record per commit, then its --numstat lines. */
export const LOG_FORMAT = `--format=${RECORD}%H${FIELD}%P${FIELD}%an${FIELD}%ct${FIELD}%s${FIELD}%b${FIELD}`;

/**
 * Parses `git log` with LOG_FORMAT and --numstat: hash, parents, author, commit time,
 * subject, body, then one "added<TAB>removed<TAB>path" line per file ("-" for a binary file).
 */
export function parseLog(output) {
  return output
    .split(RECORD)
    .filter((record) => record.trim() !== '')
    .map((record) => {
      const [hash, parents, author, seconds, subject, body, numstat = ''] = record.split(FIELD);
      let filesChanged = 0;
      let insertions = 0;
      let deletions = 0;
      for (const line of numstat.split('\n')) {
        const match = /^(\d+|-)\t(\d+|-)\t/.exec(line);
        if (!match) continue;
        filesChanged += 1;
        if (match[1] !== '-') insertions += Number(match[1]);
        if (match[2] !== '-') deletions += Number(match[2]);
      }
      return {
        hash,
        shortHash: hash.slice(0, 7),
        parents: parents ? parents.split(' ').filter(Boolean) : [],
        subject,
        body: (body ?? '').trim(),
        author,
        committedAt: Number(seconds) * 1000,
        filesChanged,
        insertions,
        deletions,
      };
    });
}

/**
 * What Git says about the folder at `path`. Never throws for a problem with the folder;
 * the answer's `state` says what was found:
 *   ok              read; the other fields are filled in
 *   missing         no folder at that path
 *   not_repository  a folder, but not inside a Git repository
 *   unsafe          Git refused it as owned by someone else (safe.directory)
 *   git_missing     no `git` program on this computer
 *   error           Git failed for another reason; `message` says what it said
 */
export async function readRepository(path, now = Date.now()) {
  const checkedAt = now;
  if (typeof path !== 'string' || path.trim() === '' || path.includes('\0') || !isAbsolute(path.trim())) {
    return { state: 'missing', checkedAt, message: 'The folder must be a full path, such as C:\\work\\atlas or /home/me/atlas.' };
  }
  const folder = path.trim();
  try {
    if (!(await stat(folder)).isDirectory()) return { state: 'missing', checkedAt, message: 'That path is a file, not a folder.' };
  } catch {
    return { state: 'missing', checkedAt, message: 'There is no folder at that path on this computer.' };
  }

  let root;
  try {
    // Git writes C:/work/atlas on Windows; show it the way the system writes paths.
    root = normalize((await git(folder, ['rev-parse', '--show-toplevel'])).trim());
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'git_missing', checkedAt, message: 'Git is not installed on this computer, or is not on the PATH.' };
    if (/dubious ownership|safe\.directory/i.test(error.message)) {
      return { state: 'unsafe', checkedAt, message: 'Git will not read this folder because it belongs to another user. Git’s safe.directory setting controls this; Prodometer does not change it.' };
    }
    if (/not a git repository/i.test(error.message)) return { state: 'not_repository', checkedAt, message: 'This folder is not inside a Git repository.' };
    return { state: 'error', checkedAt, message: error.message };
  }

  try {
    const global = await workingTreeOverrides(folder);
    if (!global) return { state: 'error', checkedAt, message: FILTER_PROBLEM };
    const [statusOutput, logOutput, remoteUrl, originHead] = await Promise.all([
      git(folder, [...global, 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal']),
      // An empty repository has no commits, and `log` fails for that.
      // Topological order keeps each branch's commits together, which the graph needs. A
      // merge's numbers are against its first parent: what the merge brought in.
      gitOrNull(folder, ['log', 'HEAD', `-n${RECENT_COMMITS}`, '--topo-order', '--numstat', '--diff-merges=first-parent', '--no-renames', LOG_FORMAT]),
      gitOrNull(folder, ['config', '--get', 'remote.origin.url']),
      gitOrNull(folder, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']),
    ]);
    const status = parseStatus(statusOutput);
    const defaultBranch = originHead ? originHead.trim().replace(/^origin\//, '') || null : null;
    return {
      state: 'ok',
      checkedAt,
      root,
      branch: status.branch,
      headHash: status.oid,
      upstream: status.upstream ? { name: status.upstream, ahead: status.ahead, behind: status.behind } : null,
      changes: { staged: status.staged, unstaged: status.unstaged, untracked: status.untracked, conflicted: status.conflicted },
      recentCommits: logOutput ? parseLog(logOutput) : [],
      remoteUrl: withoutCredentials(remoteUrl ? remoteUrl.trim() : null),
      defaultBranch,
    };
  } catch (error) {
    return { state: 'error', checkedAt, message: error.message };
  }
}

// ---- Diffs ------------------------------------------------------------------
//
// Four comparisons, as the desktop app's core makes them (crates/prodometer-core/src/
// integrations/git.rs):
//   upstream     the branch and its staged changes against its upstream as Git last fetched
//                it: `git diff --cached <upstream>`, the index against the upstream commit;
//   uncommitted  the working tree against HEAD, plus new files Git does not track, read here;
//   branch       HEAD against where it left the default branch (origin/HEAD, main, master);
//   commit       one commit against its first parent.
// Safeguards:
//   * only a linked repository: the folder is looked up from the workspace's saved data
//     (preview-documents.mjs `repositoryRoot`), never taken from the request;
//   * nothing runs but Git itself: --no-ext-diff ignores diff.external and any diff driver's
//     `command`, --no-textconv ignores text converters; comparing the index or commits means
//     no clean filter runs, and the one comparison that reads the working tree switches off
//     every filter driver the repository's config names (filterOverrides);
//   * a commit is given as hexadecimal only, so it can never read as an option;
//   * no network: nothing is fetched; the upstream answer says when the last fetch was;
//   * bounded: the patch Git may write is capped at MAX_DIFF_BYTES, and at most
//     MAX_DIFF_FILES files and MAX_DIFF_LINES lines (MAX_FILE_LINES a file) are returned.
//     Binary files are named, never shown.
// Nothing of a diff is stored; it is read again each time it is asked for.

export const MAX_DIFF_BYTES = 4 * 1024 * 1024;
export const MAX_DIFF_FILES = 300;
export const MAX_DIFF_LINES = 20_000;
export const MAX_FILE_LINES = 2_000;
const MAX_UNTRACKED_BYTES = 1024 * 1024;
const GIT_MISSING = 'Git is not installed on this computer, or is not on the PATH.';

export const DIFF_SOURCES = ['upstream', 'uncommitted', 'branch', 'commit'];
const isHash = (text, min = 7) => typeof text === 'string' && new RegExp(`^[0-9a-f]{${min},64}$`).test(text);

/**
 * The Git arguments for a diff: `global` options first (such as -c settings), then the
 * subcommand, the built-in-diff-only flags and the revisions. Exported so the tests can
 * check the safeguards are there.
 */
export function diffArguments(global, command, revisions, { ignoreWhitespace = false } = {}) {
  return [
    ...global,
    '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false',
    ...command,
    '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', '--unified=3', '--src-prefix=a/', '--dst-prefix=b/',
    ...(ignoreWhitespace ? ['--ignore-all-space'] : []),
    ...revisions,
    '--',
  ];
}

/**
 * -c settings that switch off every filter driver named in `configNames` (the output of
 * `git config -z --name-only --get-regexp ^filter\.`), or null when a driver's name cannot
 * be written as a -c setting.
 */
export function filterOverrides(configNames) {
  const drivers = new Set();
  for (const name of configNames.split(/[\0\n]/).map((n) => n.trim()).filter(Boolean)) {
    if (!name.startsWith('filter.')) continue;
    const rest = name.slice('filter.'.length);
    const dot = rest.lastIndexOf('.');
    if (dot > 0) drivers.add(rest.slice(0, dot));
  }
  const args = [];
  for (const driver of [...drivers].sort()) {
    if (driver.includes('=')) return null;
    for (const setting of ['clean=', 'smudge=', 'process=', 'required=false']) args.push('-c', `filter.${driver}.${setting}`);
  }
  return args;
}

/** Undoes Git's quoting of an unusual path ("a\tb" with C-style escapes); others pass through. */
export function unquotePath(text) {
  if (!text.startsWith('"') || !text.endsWith('"')) return text;
  const bytes = [];
  const body = text.slice(1, -1);
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch !== '\\') {
      bytes.push(...Buffer.from(ch, 'utf8'));
      continue;
    }
    const next = body[i + 1];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(body.slice(i + 1, i + 4), 8));
      i += 3;
    } else {
      bytes.push({ n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 }[next] ?? next.charCodeAt(0));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** The path after an a/ or b/ prefix in a ---/+++ line, or null for /dev/null. */
function sidePath(text) {
  const path = unquotePath(text.replace(/\t$/, ''));
  if (path === '/dev/null') return null;
  return path.replace(/^[ab]\//, '');
}

/**
 * Parses a unified diff from `git diff` into files, hunks and lines. Counts every line, but
 * keeps at most `maxFileLines` lines a file and `maxLines` in all, and `maxFiles` files.
 */
export function parseDiff(output, { maxFiles = MAX_DIFF_FILES, maxLines = MAX_DIFF_LINES, maxFileLines = MAX_FILE_LINES } = {}) {
  const files = [];
  let omittedFiles = 0;
  let kept = 0;
  let file = null;
  let hunk = null;
  let oldLine = 0;
  let newLine = 0;

  const finish = () => {
    if (!file) return;
    if (file.path === null) file.path = file.oldPath ?? '';
    if (file.oldPath === file.path) file.oldPath = null;
    if (files.length < maxFiles) files.push(file);
    else omittedFiles += 1;
    file = null;
    hunk = null;
  };

  for (const raw of output.split('\n')) {
    // A file with Windows line endings keeps a carriage return on each line; it is not shown.
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.startsWith('diff --git ')) {
      finish();
      const rest = line.slice('diff --git '.length);
      // "a/P b/P" for a file that kept its name; renames are read from their own lines.
      const half = (rest.length - 1) / 2;
      const same = Number.isInteger(half) && rest.slice(0, half).replace(/^"?a\//, '') === rest.slice(half + 1).replace(/^"?b\//, '');
      const guessed = same ? unquotePath(rest.slice(half + 1)).replace(/^b\//, '') : null;
      file = { path: guessed, oldPath: guessed, change: 'modified', binary: false, insertions: 0, deletions: 0, hunks: [], truncated: false, shown: 0 };
      continue;
    }
    if (!file) continue;
    if (!hunk) {
      if (line.startsWith('new file mode')) file.change = 'added';
      else if (line.startsWith('deleted file mode')) file.change = 'removed';
      else if (line.startsWith('rename from ')) { file.oldPath = unquotePath(line.slice('rename from '.length)); file.change = 'renamed'; }
      else if (line.startsWith('rename to ')) { file.path = unquotePath(line.slice('rename to '.length)); file.change = 'renamed'; }
      else if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true;
      else if (line.startsWith('--- ')) { const p = sidePath(line.slice(4)); if (p !== null) file.oldPath = p; }
      else if (line.startsWith('+++ ')) { const p = sidePath(line.slice(4)); file.path = p ?? file.oldPath; }
    }
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      hunk = { header: line, lines: [] };
      if (!file.truncated) file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    let entry = null;
    if (line.startsWith('+')) {
      file.insertions += 1;
      entry = { kind: 'added', text: line.slice(1), oldLine: null, newLine: newLine++ };
    } else if (line.startsWith('-')) {
      file.deletions += 1;
      entry = { kind: 'removed', text: line.slice(1), oldLine: oldLine++, newLine: null };
    } else if (line.startsWith(' ')) {
      entry = { kind: 'context', text: line.slice(1), oldLine: oldLine++, newLine: newLine++ };
    } else if (line.startsWith('\\')) {
      continue; // "\ No newline at end of file"
    }
    if (!entry) continue;
    if (file.shown >= maxFileLines || kept >= maxLines) {
      file.truncated = true;
      continue;
    }
    hunk.lines.push(entry);
    file.shown += 1;
    kept += 1;
  }
  finish();
  return { files: files.map(({ shown: _shown, ...f }) => f), omittedFiles };
}

const emptyDiff = (checkedAt, source) => ({ source, checkedAt, message: null, base: null, baseHash: null, fetchedAt: null, files: [], omittedFiles: 0, unstaged: 0, untracked: 0, commit: null });

/** The full hash a name points to, or null. `name` is fixed or checked hexadecimal. */
async function commitOf(root, name) {
  const out = await gitOrNull(root, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`]);
  const hash = out ? out.trim() : '';
  return isHash(hash, 40) ? hash : null;
}

/**
 * The -c settings that switch off the repository's filter drivers, read from its config, or
 * null when they cannot all be switched off. Whatever reads the working tree uses them:
 * `git status` hashes a file it is unsure of again, which would run its clean filter.
 */
async function workingTreeOverrides(root) {
  let names = '';
  try {
    names = await git(root, ['config', '-z', '--name-only', '--get-regexp', '^filter\\.']);
  } catch (error) {
    if (error.code === 'ENOENT') throw error;
    names = ''; // Git exits with 1 when nothing matches.
  }
  return filterOverrides(names);
}

const FILTER_PROBLEM = "This repository's configuration names a filter Prodometer cannot switch off, so it does not read the working tree. Use Git in a terminal.";

async function changeCounts(root, global) {
  const out = global ? await gitOrNull(root, [...global, 'status', '--porcelain=v2', '-z', '--untracked-files=normal']) : null;
  return out ? parseStatus(out) : { unstaged: 0, untracked: 0 };
}

/** Runs the diff and fills `found` with its files, or says why it could not. */
async function fromPatch(found, root, args, terminalHint) {
  try {
    return { ...found, state: 'ok', ...parseDiff(await git(root, args, MAX_DIFF_BYTES)) };
  } catch (error) {
    if (error.code === 'ENOENT') return { ...found, state: 'git_missing', message: GIT_MISSING };
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || /maxBuffer/i.test(error.message)) {
      return { ...found, state: 'too_large', message: `The changes are larger than ${MAX_DIFF_BYTES / (1024 * 1024)} MB of text, so they are not shown here. Use ${terminalHint} in a terminal.` };
    }
    return { ...found, state: 'error', message: error.message };
  }
}

async function upstreamDiff(root, checkedAt, options) {
  const empty = emptyDiff(checkedAt, 'upstream');
  let base;
  try {
    base = (await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])).trim();
  } catch (error) {
    if (error.code === 'ENOENT') return { ...empty, state: 'git_missing', message: GIT_MISSING };
    return { ...empty, state: 'no_upstream', message: 'This branch does not track a branch on the remote, so there is nothing to compare it with. Push it once, or set its upstream with git branch -u.' };
  }
  const baseHash = await commitOf(root, '@{upstream}');
  if (!baseHash) return { ...empty, state: 'error', base, message: 'Git did not give a commit for the upstream branch.' };

  // The last fetch, from FETCH_HEAD's time. A clone that was never fetched again has none.
  let fetchedAt = null;
  const fetchHead = await gitOrNull(root, ['rev-parse', '--git-path', 'FETCH_HEAD']);
  if (fetchHead) {
    try {
      fetchedAt = Math.round((await stat(resolvePath(root, fetchHead.trim()))).mtimeMs);
    } catch {
      fetchedAt = null;
    }
  }
  const status = await changeCounts(root, await workingTreeOverrides(root).catch(() => null));
  const found = { ...empty, base, baseHash, fetchedAt, unstaged: status.unstaged, untracked: status.untracked };
  return fromPatch(found, root, diffArguments([], ['diff', '--cached'], [baseHash], options), `git diff --cached ${base}`);
}

async function uncommittedDiff(root, checkedAt, options) {
  const empty = emptyDiff(checkedAt, 'uncommitted');
  let global;
  try {
    global = await workingTreeOverrides(root);
  } catch {
    return { ...empty, state: 'git_missing', message: GIT_MISSING };
  }
  if (!global) return { ...empty, state: 'error', message: FILTER_PROBLEM };
  // Before the first commit there is nothing to compare with but the empty tree.
  let base = 'HEAD';
  let baseHash = await commitOf(root, 'HEAD');
  if (!baseHash) {
    const tree = await gitOrNull(root, ['hash-object', '-t', 'tree', '--stdin']);
    if (!tree) return { ...empty, state: 'error', message: 'Git did not give the last commit to compare with.' };
    base = 'an empty repository';
    baseHash = tree.trim();
  }
  const status = await changeCounts(root, global);
  const found = await fromPatch({ ...empty, base, baseHash, unstaged: status.unstaged, untracked: status.untracked }, root, diffArguments(global, ['diff'], [baseHash], options), 'git diff HEAD');
  if (found.state !== 'ok') return found;

  // New files Git does not track are not part of any diff; they are read here, as text.
  const list = await gitOrNull(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  let kept = found.files.reduce((n, f) => n + f.hunks.reduce((m, h) => m + h.lines.length, 0), 0);
  for (const path of (list ?? '').split('\0').filter((p) => p !== '' && !p.endsWith('/'))) {
    if (found.files.length >= MAX_DIFF_FILES) {
      found.omittedFiles += 1;
      continue;
    }
    const file = await untrackedFile(root, path, kept);
    if (file) {
      kept += file.hunks.reduce((m, h) => m + h.lines.length, 0);
      found.files.push(file);
    }
  }
  return found;
}

/** A new file as a diff that adds every line; null when it is not a file inside `root`. */
async function untrackedFile(root, relative, kept) {
  if (isAbsolute(relative) || relative.split('/').some((s) => s === '' || s === '.' || s === '..')) return null;
  const full = resolvePath(root, ...relative.split('/'));
  let info;
  try {
    info = await lstat(full);
  } catch {
    return null;
  }
  const file = { path: relative, oldPath: null, change: 'added', binary: false, insertions: 0, deletions: 0, hunks: [], truncated: false };
  let bytes;
  if (info.isSymbolicLink()) {
    // Git keeps a link as the path it points to; so is it shown. The link is not followed.
    bytes = Buffer.from(await readlink(full), 'utf8');
  } else if (info.isFile()) {
    const real = await realpath(full).catch(() => null);
    const realRoot = await realpath(root).catch(() => root);
    if (!real || !(real === realRoot || real.startsWith(realRoot + sep))) return null;
    const handle = await open(real, 'r');
    try {
      const buffer = Buffer.alloc(Math.min(info.size, MAX_UNTRACKED_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      bytes = buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
    file.truncated = info.size > MAX_UNTRACKED_BYTES;
  } else {
    return null;
  }
  if (bytes.subarray(0, 8000).includes(0)) return { ...file, binary: true, truncated: false };
  const text = bytes.toString('utf8');
  const lines = text === '' ? [] : text.replace(/\n$/, '').split('\n');
  const hunk = { header: `@@ -0,0 +1,${lines.length} @@`, lines: [] };
  lines.forEach((line, i) => {
    file.insertions += 1;
    if (hunk.lines.length >= MAX_FILE_LINES || kept + hunk.lines.length >= MAX_DIFF_LINES) {
      file.truncated = true;
      return;
    }
    hunk.lines.push({ kind: 'added', text: line.replace(/\r$/, ''), oldLine: null, newLine: i + 1 });
  });
  if (lines.length > 0) file.hunks.push(hunk);
  return file;
}

/** The branch the work started from: where origin/HEAD points, else the usual names. */
async function defaultBranch(root) {
  const names = [];
  const head = await gitOrNull(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (head && head.trim()) names.push(head.trim());
  names.push('origin/main', 'origin/master', 'main', 'master');
  for (const name of names) {
    if (name.startsWith('-')) continue;
    const hash = await commitOf(root, name);
    if (hash) return { name, hash };
  }
  return null;
}

async function branchDiff(root, checkedAt, options) {
  const empty = emptyDiff(checkedAt, 'branch');
  const head = await commitOf(root, 'HEAD');
  if (!head) {
    return (await gitVersion()) === null
      ? { ...empty, state: 'git_missing', message: GIT_MISSING }
      : { ...empty, state: 'no_commits', message: 'This repository has no commits yet.' };
  }
  const start = await defaultBranch(root);
  if (!start) return { ...empty, state: 'no_base', message: 'Git knows no default branch here (no origin/HEAD, main or master), so there is nothing to compare the branch with.' };
  const fork = ((await gitOrNull(root, ['merge-base', head, start.hash])) ?? '').trim();
  if (!isHash(fork, 40)) return { ...empty, state: 'no_base', message: `This branch shares no history with ${start.name}, so there is nothing to compare.` };
  return fromPatch({ ...empty, base: start.name, baseHash: fork }, root, diffArguments([], ['diff'], [fork, head], options), `git diff ${fork} HEAD`);
}

async function commitDiff(root, checkedAt, sha, options) {
  const empty = emptyDiff(checkedAt, 'commit');
  const full = isHash(sha) ? await commitOf(root, sha) : null;
  if (!full) {
    return (await gitVersion()) === null
      ? { ...empty, state: 'git_missing', message: GIT_MISSING }
      : { ...empty, state: 'no_commit', message: `This repository has no commit ${sha}. It may not have been fetched yet.` };
  }
  const log = await gitOrNull(root, ['log', '-1', '--numstat', '--diff-merges=first-parent', '--no-renames', LOG_FORMAT, full, '--']);
  const commit = log ? (parseLog(log)[0] ?? null) : null;
  const parent = commit?.parents[0] ?? null;
  const found = { ...empty, base: parent ? parent.slice(0, 7) : 'nothing (the first commit)', baseHash: parent, commit };
  // A merge is shown against its first parent: what the merge brought in.
  return fromPatch(found, root, diffArguments([], ['show', '--format=', '--diff-merges=first-parent'], [full], options), `git show ${full.slice(0, 12)}`);
}

/**
 * The linked repository at `root` compared as `request.source` says (the upstream when left
 * out). Never throws for a problem with the repository; `state` says what was found:
 *   ok           read; `files` holds the differences (empty when there are none)
 *   no_upstream  the branch tracks no remote branch, so there is nothing to compare with
 *   no_base      no default branch, or no shared history with it
 *   no_commits   the repository has no commits yet
 *   no_commit    the repository does not have that commit
 *   too_large    the diff is larger than MAX_DIFF_BYTES; nothing is shown
 *   git_missing  no `git` program on this computer
 *   error        Git failed for another reason
 */
export async function readDiff(root, now = Date.now(), request = {}) {
  const source = request.source ?? 'upstream';
  const options = { ignoreWhitespace: request.ignoreWhitespace === true };
  if (source === 'uncommitted') return uncommittedDiff(root, now, options);
  if (source === 'branch') return branchDiff(root, now, options);
  if (source === 'commit') return commitDiff(root, now, String(request.commit ?? '').toLowerCase(), options);
  return upstreamDiff(root, now, options);
}

/**
 * The diff handler, mounted at DIFF_PATH.
 *   GET  (no query)                       { available: true }
 *   GET  ?workspace=<id>&repository=<id>  what readDiff found for that linked repository;
 *        &source=<upstream|uncommitted|branch|commit>&commit=<hash>&ignoreWhitespace=1
 */
export function createDiffHandler(dataDir, read = readDiff) {
  return async (req, res) => {
    const why = refusal(req);
    if (why) return send(res, 403, { error: why });
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.search === '') return send(res, 200, { available: true });
    try {
      const source = url.searchParams.get('source') ?? 'upstream';
      const commit = (url.searchParams.get('commit') ?? '').toLowerCase();
      if (!DIFF_SOURCES.includes(source) || (source === 'commit' && !isHash(commit))) {
        return send(res, 400, { error: 'Unknown comparison, or the commit is not a hash.' });
      }
      const root = await repositoryRoot(dataDir, url.searchParams.get('workspace'), url.searchParams.get('repository'));
      return send(res, 200, await read(root, Date.now(), { source, commit, ignoreWhitespace: url.searchParams.get('ignoreWhitespace') === '1' }));
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500;
      return send(res, status, { error: error instanceof Error ? error.message : 'Could not compare the repository.' });
    }
  };
}

/** The installed Git's version, such as "2.56.1", or null when there is no Git. */
export async function gitVersion() {
  const output = await gitOrNull(process.cwd(), ['--version']);
  return output ? (/(\d+\.\d+\.\d+)/.exec(output)?.[1] ?? output.trim()) : null;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Too large.'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * The request handler, mounted at GIT_PATH.
 *   GET  /                  { gitVersion }: the installed Git's version, or null if none
 *   POST /   body { path }  what readRepository found
 * The path travels in the body, not the address, so it stays out of logs and history.
 */
export function createGitHandler(read = readRepository, version = gitVersion) {
  return async (req, res) => {
    const why = refusal(req);
    if (why) return send(res, 403, { error: why });
    if (req.method === 'GET') return send(res, 200, { gitVersion: await version() });
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });
    try {
      const body = JSON.parse(await readBody(req));
      if (typeof body?.path !== 'string') return send(res, 400, { error: 'Missing the folder to read.' });
      return send(res, 200, await read(body.path));
    } catch (error) {
      return send(res, error instanceof SyntaxError ? 400 : 500, { error: error instanceof Error ? error.message : 'Could not read the repository.' });
    }
  };
}

/** The Vite plugin: reads repositories with Git while the dev server runs. */
export function previewGit(dataDir = defaultDataDir()) {
  return {
    name: 'prodometer-preview-git',
    configureServer(server) {
      server.middlewares.use(DIFF_PATH, createDiffHandler(dataDir));
      server.middlewares.use(GIT_PATH, createGitHandler());
    },
  };
}
