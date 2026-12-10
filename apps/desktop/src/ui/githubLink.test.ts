import { describe, expect, it } from 'vitest';
import { parseGitHubLink } from './githubLink';

describe('parseGitHubLink', () => {
  it.each([
    'https://github.com/example-org/atlas-web',
    'https://github.com/example-org/atlas-web.git',
    'https://github.com/example-org/atlas-web/',
    'https://github.com/example-org/atlas-web/tree/main/src',
    'git@github.com:example-org/atlas-web.git',
    'ssh://git@github.com/example-org/atlas-web.git',
    'github.com/example-org/atlas-web',
    '  https://github.com/example-org/atlas-web?tab=readme  ',
  ])('reads %s', (text) => {
    expect(parseGitHubLink(text)).toEqual({ owner: 'example-org', repo: 'atlas-web', url: 'https://github.com/example-org/atlas-web' });
  });

  it('keeps dots inside a repository name', () => {
    expect(parseGitHubLink('https://github.com/example-org/site.example.git')?.repo).toBe('site.example');
  });

  it.each(['', 'https://example.invalid/example-org/atlas-web', 'https://github.com/example-org', 'C:\\work\\atlas'])('does not read %j', (text) => {
    expect(parseGitHubLink(text)).toBeNull();
  });
});
