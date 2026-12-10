// Web addresses in written text become links; nothing else does, and no text is lost.

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LinkedText, splitLinks } from './LinkedText';

afterEach(cleanup);

function links(text: string): string[] {
  return splitLinks(text)
    .filter((part) => part.kind === 'link')
    .map((part) => part.text);
}

describe('splitLinks', () => {
  it('finds http and https addresses and keeps the text around them', () => {
    const text = 'Demo: https://meet.example.com/join?id=1&x=%2F\nNotes at http://wiki.example.org/page';
    expect(links(text)).toEqual(['https://meet.example.com/join?id=1&x=%2F', 'http://wiki.example.org/page']);
    expect(
      splitLinks(text)
        .map((part) => part.text)
        .join(''),
    ).toBe(text);
  });

  it('leaves sentence punctuation and unmatched brackets out of the address', () => {
    expect(links('See https://a.example/b.')).toEqual(['https://a.example/b']);
    expect(links('(see https://a.example/b)')).toEqual(['https://a.example/b']);
    expect(links('https://en.example.org/wiki/Thing_(idea), then')).toEqual(['https://en.example.org/wiki/Thing_(idea)']);
  });

  it('never makes a link of another scheme or a bare word', () => {
    expect(links('javascript:alert(1) file:///C:/x mailto:a@example.com example.com https://')).toEqual([]);
  });

  it('returns plain text unchanged', () => {
    expect(splitLinks('No address here.')).toEqual([{ kind: 'text', text: 'No address here.' }]);
    expect(splitLinks('')).toEqual([]);
  });
});

describe('LinkedText', () => {
  it('draws each address as a named capsule that opens the whole address in a new window', () => {
    const address = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0';
    const { container } = render(<LinkedText text={`Join at ${address} today`} />);
    const anchor = container.querySelector('a');
    expect(anchor?.getAttribute('href')).toBe(address);
    expect(anchor?.getAttribute('title')).toBe(address);
    expect(anchor?.getAttribute('target')).toBe('_blank');
    expect(anchor?.getAttribute('rel')).toBe('noreferrer noopener');
    expect(anchor?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.textContent).toBe('Join at Teams meeting today');
  });

  it('names an address it does not recognise by its site', () => {
    const { container } = render(<LinkedText text="https://www.example.org/some/page" />);
    expect(container.textContent).toBe('example.org');
  });
});
