// What a web address points at, read from the address alone (nothing is fetched), so a link
// in written text can be shown as a short capsule: "Teams meeting", "billing #42", "Google Doc".
// An address nothing here recognises is shown as its site's name.

export type LinkKind = 'meeting' | 'chat' | 'pull_request' | 'issue' | 'commit' | 'repository' | 'document' | 'spreadsheet' | 'slides' | 'design' | 'web';

export interface LinkDescription {
  kind: LinkKind;
  label: string;
}

/** True for `host` itself and any of its subdomains. */
function on(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** The address's path cut into its decoded segments. */
function segments(url: URL): string[] {
  return url.pathname
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
}

function teams(url: URL): LinkDescription {
  // A meeting is a meetup-join link, or the launcher with type=meet or a /meet/ target.
  const target = `${url.pathname} ${url.searchParams.get('url') ?? ''}`.toLowerCase();
  const meeting = url.searchParams.get('type') === 'meet' || target.includes('meetup-join') || target.includes('/meet/');
  return meeting ? { kind: 'meeting', label: 'Teams meeting' } : { kind: 'chat', label: 'Teams' };
}

function github(url: URL): LinkDescription {
  const [owner, repo, section, id] = segments(url);
  if (!owner || !repo) return { kind: 'web', label: 'GitHub' };
  if (section === 'pull' && id) return { kind: 'pull_request', label: `${repo} #${id}` };
  if (section === 'issues' && id) return { kind: 'issue', label: `${repo} #${id}` };
  if (section === 'commit' && id) return { kind: 'commit', label: `${repo} ${id.slice(0, 7)}` };
  return { kind: 'repository', label: `${owner}/${repo}` };
}

function google(url: URL): LinkDescription | null {
  const [first] = segments(url);
  if (first === 'document') return { kind: 'document', label: 'Google Doc' };
  if (first === 'spreadsheets') return { kind: 'spreadsheet', label: 'Google Sheet' };
  if (first === 'presentation') return { kind: 'slides', label: 'Google Slides' };
  return null;
}

/** SharePoint and OneDrive sharing links name the Office app in a `:w:`, `:x:` or `:p:` segment. */
function office(url: URL): LinkDescription {
  const parts = segments(url);
  if (parts.includes(':w:')) return { kind: 'document', label: 'Word document' };
  if (parts.includes(':x:')) return { kind: 'spreadsheet', label: 'Excel workbook' };
  if (parts.includes(':p:')) return { kind: 'slides', label: 'PowerPoint' };
  return { kind: 'document', label: on(url.hostname, 'sharepoint.com') ? 'SharePoint' : 'OneDrive' };
}

/** The site's own name: the host without `www.`. */
function site(url: URL): string {
  return url.hostname.replace(/^www\./, '');
}

export function describeLink(address: string): LinkDescription {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return { kind: 'web', label: address };
  }
  const host = url.hostname.toLowerCase();
  if (on(host, 'teams.microsoft.com') || on(host, 'teams.live.com')) return teams(url);
  if (on(host, 'zoom.us') && /^\/(j|my|w)\//.test(url.pathname)) return { kind: 'meeting', label: 'Zoom meeting' };
  if (host === 'meet.google.com') return { kind: 'meeting', label: 'Google Meet' };
  if (host === 'github.com') return github(url);
  if (host === 'docs.google.com') return google(url) ?? { kind: 'document', label: 'Google Docs' };
  if (on(host, 'sharepoint.com') || host === '1drv.ms' || on(host, 'onedrive.live.com')) return office(url);
  if (on(host, 'figma.com')) return { kind: 'design', label: 'Figma file' };
  return { kind: 'web', label: site(url) };
}
