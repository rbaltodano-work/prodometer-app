// Naming a web address by what it points at, from the address alone.

import { describe, expect, it } from 'vitest';
import { describeLink } from './linkKind';

describe('describeLink', () => {
  it('recognises meetings', () => {
    // The Teams launcher form, as pasted from a meeting invitation.
    expect(describeLink('https://teams.microsoft.com/dl/launcher/launcher.html?url=%2F_%23%2Fmeet%2F123%3Fp%3Dabc&type=meet&directDl=true')).toEqual({ kind: 'meeting', label: 'Teams meeting' });
    expect(describeLink('https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d')).toEqual({ kind: 'meeting', label: 'Teams meeting' });
    expect(describeLink('https://teams.microsoft.com/l/channel/19%3aabc/General')).toEqual({ kind: 'chat', label: 'Teams' });
    expect(describeLink('https://example.zoom.us/j/123456789?pwd=x')).toEqual({ kind: 'meeting', label: 'Zoom meeting' });
    expect(describeLink('https://meet.google.com/abc-defg-hij')).toEqual({ kind: 'meeting', label: 'Google Meet' });
  });

  it('recognises GitHub pull requests, issues, commits and repositories', () => {
    expect(describeLink('https://github.com/acme/billing/pull/42')).toEqual({ kind: 'pull_request', label: 'billing #42' });
    expect(describeLink('https://github.com/acme/billing/issues/7#issuecomment-1')).toEqual({ kind: 'issue', label: 'billing #7' });
    expect(describeLink('https://github.com/acme/billing/commit/0123456789abcdef')).toEqual({ kind: 'commit', label: 'billing 0123456' });
    expect(describeLink('https://github.com/acme/billing')).toEqual({ kind: 'repository', label: 'acme/billing' });
  });

  it('recognises office documents', () => {
    expect(describeLink('https://docs.google.com/document/d/abc/edit')).toEqual({ kind: 'document', label: 'Google Doc' });
    expect(describeLink('https://docs.google.com/spreadsheets/d/abc/edit')).toEqual({ kind: 'spreadsheet', label: 'Google Sheet' });
    expect(describeLink('https://docs.google.com/presentation/d/abc/edit')).toEqual({ kind: 'slides', label: 'Google Slides' });
    expect(describeLink('https://contoso.sharepoint.com/:x:/s/team/EabC?e=1')).toEqual({ kind: 'spreadsheet', label: 'Excel workbook' });
    expect(describeLink('https://contoso.sharepoint.com/:w:/s/team/EabC')).toEqual({ kind: 'document', label: 'Word document' });
    expect(describeLink('https://contoso.sharepoint.com/sites/team')).toEqual({ kind: 'document', label: 'SharePoint' });
    expect(describeLink('https://www.figma.com/design/abc/Board')).toEqual({ kind: 'design', label: 'Figma file' });
  });

  it('names anything else by its site, and is not fooled by a look-alike host', () => {
    expect(describeLink('https://www.example.org/a/b')).toEqual({ kind: 'web', label: 'example.org' });
    expect(describeLink('https://teams.microsoft.com.example.net/meet/1?type=meet')).toEqual({ kind: 'web', label: 'teams.microsoft.com.example.net' });
    expect(describeLink('https://notgithub.com/acme/billing/pull/1')).toEqual({ kind: 'web', label: 'notgithub.com' });
  });
});
