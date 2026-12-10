// Reads a pasted GitHub address so the "Link a repository" form can fill in the rest.
// This only reads text; whether a remote is allowed is still decided by prodometer-core.

export interface GitHubLink {
  owner: string;
  repo: string;
  /** The address to store: https://github.com/owner/repo (no .git, no page path). */
  url: string;
}

const PATTERNS = [
  // https://github.com/owner/repo, with .git, a trailing slash, or a page such as /tree/main.
  /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i,
  // git@github.com:owner/repo.git
  /^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i,
  // ssh://git@github.com/owner/repo.git
  /^ssh:\/\/git@github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i,
  // github.com/owner/repo pasted without the scheme.
  /^(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i,
];

/** The owner and repository named by a pasted GitHub address, or null when it is not one. */
export function parseGitHubLink(text: string): GitHubLink | null {
  const trimmed = text.trim();
  for (const pattern of PATTERNS) {
    const match = pattern.exec(trimmed);
    if (match?.[1] && match[2]) return { owner: match[1], repo: match[2], url: `https://github.com/${match[1]}/${match[2]}` };
  }
  return null;
}
