// Reads linked repositories with Git for the browser preview.
//
// The browser cannot run programs, so while the Vite dev server runs this plugin reads a
// folder with the `git` executable on the page's behalf: the branch, its upstream, the
// latest commits and how many files have uncommitted changes. It is the preview's stand-in
// for the desktop app's Git integration (docs/architecture.md, Integrations), and follows
// the same rules:
//
//   * read-only subcommands only (rev-parse, status, log, config, symbolic-ref), never
//     anything that stages, commits, fetches, pushes or merges;
//   * run with an argument array, never a shell string;
//   * optional locks off (GIT_OPTIONAL_LOCKS=0), so reading never contends with the
//     person's own Git commands, and core.fsmonitor off, so a repository's own config
//     cannot make a read start another program;
//   * Git's own safe.directory check is left as it is: a folder owned by someone else is
//     reported, not read.
//
// Reading a folder this way is the same as running `git status` and `git log` in it
// yourself: a repository's local config can still name filters Git runs while comparing
// files. Link only folders you would run Git in.
//
// Like the store (preview-store.mjs), it answers only requests addressed to this computer,
// from the page it serves, carrying the same custom header (x-prodometer-store: 1).

import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute, normalize, resolve as resolvePath } from 'node:path';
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
      ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', '-c', 'color.ui=false', ...args],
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
    const [statusOutput, logOutput, remoteUrl, originHead] = await Promise.all([
      git(folder, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal']),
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

// ---- The diff against the upstream branch ---------------------------------
//
// What the branch would bring to its upstream (as Git last fetched it) together with what is
// staged: `git diff --cached <upstream>`, the index against the upstream commit. Safeguards:
//   * only a linked repository: the folder is looked up from the workspace's saved data
//     (preview-documents.mjs `repositoryRoot`), never taken from the request;
//   * nothing runs but Git itself: --no-ext-diff ignores diff.external and any diff driver's
//     `command`, --no-textconv ignores text converters, and comparing the index (not the
//     working tree) means no clean filter runs;
//   * no network: nothing is fetched; the answer says when the last fetch was;
//   * bounded: the patch Git may write is capped at MAX_DIFF_BYTES, and at most
//     MAX_DIFF_FILES files and MAX_DIFF_LINES lines (MAX_FILE_LINES a file) are returned.
//     Binary files are named, never shown.
// Nothing of the diff is stored; it is read again each time it is asked for.

export const MAX_DIFF_BYTES = 4 * 1024 * 1024;
export const MAX_DIFF_FILES = 300;
export const MAX_DIFF_LINES = 20_000;
export const MAX_FILE_LINES = 2_000;

/** The Git arguments for the diff. Exported so the tests can check the safeguards are there. */
export function diffArguments(baseHash) {
  return [
    '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false',
    'diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', '--unified=3',
    '--src-prefix=a/', '--dst-prefix=b/', baseHash, '--',
  ];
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

/**
 * The linked repository at `root` compared with its upstream as last fetched. Never throws
 * for a problem with the repository; `state` says what was found:
 *   ok           read; `files` holds the differences (empty when there are none)
 *   no_upstream  the branch tracks no remote branch, so there is nothing to compare with
 *   too_large    the diff is larger than MAX_DIFF_BYTES; nothing is shown
 *   git_missing  no `git` program on this computer
 *   error        Git failed for another reason
 */
export async function readDiff(root, now = Date.now()) {
  const checkedAt = now;
  const empty = { checkedAt, message: null, base: null, baseHash: null, fetchedAt: null, files: [], omittedFiles: 0, unstaged: 0, untracked: 0 };
  let base;
  let baseHash;
  try {
    base = (await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])).trim();
    baseHash = (await git(root, ['rev-parse', '--verify', '--quiet', '@{upstream}^{commit}'])).trim();
  } catch (error) {
    if (error.code === 'ENOENT') return { ...empty, state: 'git_missing', message: 'Git is not installed on this computer, or is not on the PATH.' };
    return { ...empty, state: 'no_upstream', message: 'This branch does not track a branch on the remote, so there is nothing to compare it with. Push it once, or set its upstream with git branch -u.' };
  }
  if (!/^[0-9a-f]{40,64}$/.test(baseHash)) return { ...empty, state: 'error', base, message: 'Git did not give a commit for the upstream branch.' };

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

  const statusOutput = await gitOrNull(root, ['status', '--porcelain=v2', '-z', '--untracked-files=normal']);
  const status = statusOutput ? parseStatus(statusOutput) : { unstaged: 0, untracked: 0 };
  const found = { ...empty, base, baseHash, fetchedAt, unstaged: status.unstaged, untracked: status.untracked };

  let patch;
  try {
    patch = await git(root, diffArguments(baseHash), MAX_DIFF_BYTES);
  } catch (error) {
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || /maxBuffer/i.test(error.message)) {
      return { ...found, state: 'too_large', message: `The changes are larger than ${MAX_DIFF_BYTES / (1024 * 1024)} MB of text, so they are not shown here. Use git diff --cached ${base} in a terminal.` };
    }
    return { ...found, state: 'error', message: error.message };
  }
  return { ...found, state: 'ok', ...parseDiff(patch) };
}

/**
 * The diff handler, mounted at DIFF_PATH.
 *   GET  (no query)                       { available: true }
 *   GET  ?workspace=<id>&repository=<id>  what readDiff found for that linked repository
 */
export function createDiffHandler(dataDir, read = readDiff) {
  return async (req, res) => {
    const why = refusal(req);
    if (why) return send(res, 403, { error: why });
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.search === '') return send(res, 200, { available: true });
    try {
      const root = await repositoryRoot(dataDir, url.searchParams.get('workspace'), url.searchParams.get('repository'));
      return send(res, 200, await read(root));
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
