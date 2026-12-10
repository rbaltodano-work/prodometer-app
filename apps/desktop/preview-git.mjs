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
import { isAbsolute, normalize } from 'node:path';
import { refusal } from './preview-store.mjs';

export const GIT_PATH = '/__prodometer/git';

/** Commits read for the history graph, newest first. */
const RECENT_COMMITS = 30;
const TIMEOUT_MILLIS = 10_000;
const MAX_BODY = 16 * 1024;
const MAX_OUTPUT = 8 * 1024 * 1024;
const FIELD = '\x1f';
const RECORD = '\x1e';

/** Runs one read-only Git command in `cwd`. Resolves to its output, or rejects with stderr. */
function git(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', '-c', 'color.ui=false', ...args],
      {
        cwd,
        timeout: TIMEOUT_MILLIS,
        maxBuffer: MAX_OUTPUT,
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
export function previewGit() {
  return {
    name: 'prodometer-preview-git',
    configureServer(server) {
      server.middlewares.use(GIT_PATH, createGitHandler());
    },
  };
}
