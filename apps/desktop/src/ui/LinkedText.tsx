// Text written by a person or an agent, with its web addresses made into links.
//
// Only http and https addresses become links, so text can never produce a `javascript:` or
// `file:` link. Everything else is shown exactly as written, line breaks included (`.prose`).
// Each address is drawn as a capsule naming what it points at ("Teams meeting", with an
// icon); the whole address shows on hover and is what the link opens. A link opens in a new
// window and tells the site nothing about the page it came from.

import { Fragment } from 'react';
import { LINK_KIND_ICON } from './icons';
import { describeLink } from './linkKind';

export type TextPart = { kind: 'text'; text: string } | { kind: 'link'; text: string; url: string };

const ADDRESS = /\bhttps?:\/\/[^\s<>"'`]+/gi;

/** Punctuation that ends a sentence rather than an address: "see https://a.example/b." */
const TRAILING = /[.,;:!?'"*_~]+$/;

/** Drops trailing punctuation, and a closing bracket that has no opening one in the address. */
function trimAddress(candidate: string): string {
  let address = candidate;
  for (;;) {
    const before = address;
    address = address.replace(TRAILING, '');
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
      if (address.endsWith(close) && count(address, close) > count(address, open)) address = address.slice(0, -1);
    }
    if (address === before) return address;
  }
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

function isWebAddress(address: string): boolean {
  try {
    const url = new URL(address);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
}

/** Splits `text` into plain runs and web addresses. Joining every part's `text` gives `text` back. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(ADDRESS)) {
    const start = match.index ?? 0;
    const address = trimAddress(match[0]);
    if (!isWebAddress(address)) continue;
    if (start > last) parts.push({ kind: 'text', text: text.slice(last, start) });
    parts.push({ kind: 'link', text: address, url: address });
    last = start + address.length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

export function LinkedText({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((part, index) =>
        part.kind === 'link' ? (
          <LinkCapsule key={index} url={part.url} />
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

export function LinkCapsule({ url }: { url: string }) {
  const { kind, label } = describeLink(url);
  const Icon = LINK_KIND_ICON[kind];
  return (
    <a className="link-capsule" href={url} target="_blank" rel="noreferrer noopener" title={url} data-kind={kind}>
      <Icon className="link-capsule-icon" aria-hidden="true" />
      <span className="link-capsule-label">{label}</span>
    </a>
  );
}
