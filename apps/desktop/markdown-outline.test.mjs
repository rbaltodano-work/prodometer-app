// The outline of a Markdown file: title, opening paragraph, sections and links.

import { describe, expect, it } from 'vitest';
import { outline, plainText, resolveLink } from './markdown-outline.mjs';

const KNOWN = ['AGENTS.md', 'README.md', 'docs/README.md', 'docs/plan.md', 'docs/data.md', 'docs/adr/0001.md', 'tools/README.md'];

describe('markdown outline', () => {
  it('reads the title, the first paragraph and the level-two headings', () => {
    const text = [
      '---',
      'title: ignored front matter',
      '---',
      '<div align="center">',
      '',
      '# Parcel *Atlas*',
      '',
      '![badge](https://example.invalid/b.svg) ![x](y.svg)',
      '',
      '**Every parcel on one map**, drawn from [the deeds](docs/data.md).',
      '',
      '## Getting `started`',
      '```sh',
      '# not a heading',
      '```',
      '### Deeper',
      '## Status',
    ].join('\r\n');
    expect(outline(text, 'README.md', KNOWN)).toEqual({
      title: 'Parcel Atlas',
      summary: 'Every parcel on one map, drawn from the deeds.',
      headings: ['Getting started', 'Status'],
      links: ['docs/data.md'],
    });
  });

  it('resolves links from the file’s folder, and names in the text from there or the root', () => {
    const text = [
      'Read [the plan](plan.md#goals), [the index](./README.md) and [up](../AGENTS.md).',
      'Decisions are in [ADR 1](adr/0001.md "first"). [ref]: <data.md>',
      '[tools]: ../tools/README.md',
      'Also see `docs/plan.md`, docs/data.md and missing.md, and [web](https://example.invalid/x.md).',
      '```',
      '[in code](README.md)',
      '```',
    ].join('\n');
    expect(outline(text, 'docs/README.md', KNOWN).links).toEqual(['AGENTS.md', 'docs/adr/0001.md', 'docs/data.md', 'docs/plan.md', 'tools/README.md']);
  });

  it('never links a file to itself or outside the repository', () => {
    expect(outline('[me](plan.md) [out](../../x.md) docs/plan.md', 'docs/plan.md', KNOWN).links).toEqual([]);
  });

  it('matches names without regard to case, as Windows does', () => {
    expect(outline('See DOCS/PLAN.MD', 'AGENTS.md', KNOWN).links).toEqual(['docs/plan.md']);
  });

  it('shortens a long opening paragraph on a word boundary', () => {
    const summary = outline(`${'word '.repeat(80)}end`, 'a.md', []).summary;
    expect(summary.length).toBeLessThanOrEqual(241);
    expect(summary.endsWith('word…')).toBe(true);
  });

  it('skips tables, lists and very short lines for the opening paragraph', () => {
    const text = '# T\n\n| a | b |\n|---|---|\n\n- item one here\n- item two\n\nOk.\n\nThe real opening paragraph is this one.\n';
    expect(outline(text, 'a.md', []).summary).toBe('The real opening paragraph is this one.');
  });

  it('reduces inline Markdown to plain words', () => {
    expect(plainText('A **bold** [link](x.md) with `code`, <b>html</b> and snake_case_name')).toBe('A bold link with code, html and snake_case_name');
    expect(resolveLink('docs/a.md', '/README.md')).toBe('README.md');
    expect(resolveLink('a.md', '../b.md')).toBeNull();
  });
});
