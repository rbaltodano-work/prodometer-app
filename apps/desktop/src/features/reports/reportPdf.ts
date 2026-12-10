// Lays a report's blocks out on US Letter pages and returns the PDF's bytes. pdf-lib is
// loaded only when a report is made, so it does not slow the first screen.
//
// The look follows the app's light theme: its greys, its blue for progress, its amber for
// things reopened since, soft rounded tiles and pills instead of ruled lines, and the
// gauge mark in the header. The colours are copied from styles/tokens.css (a PDF cannot
// read CSS); change them together.
//
// The PDF uses Helvetica and Courier, which every PDF reader has, so nothing is embedded.
// They cover Western European text; any character they cannot draw is shown as "?".

import type { PDFFont, PDFPage, RGB } from 'pdf-lib';
import { LOGO_FADED, LOGO_SIZE, LOGO_SOLID } from '../../ui/logoShapes';
import type { Block } from './reportDocument';

const PAGE = { width: 612, height: 792 };
const MARGIN = { side: 56, top: 56, bottom: 72 };
const RIGHT = PAGE.width - MARGIN.side;
const WIDTH = RIGHT - MARGIN.side;
/** Rows inside a project start here, and titles line up after the id column. */
const ROW_X = MARGIN.side + 14;
const ID_COLUMN = 62;

// From styles/tokens.css, light theme.
const COLOURS = {
  text: '#18191c',
  secondary: '#50545c',
  tertiary: '#686c75',
  tile: '#f1f2f4',
  track: '#e1e4e8',
  pill: '#eceef1',
  accent: '#2563eb',
  attention: '#8f5200',
  attentionSoft: '#fcf2e1',
  logo: '#202020',
};

// Characters Windows-1252 has above 0x7F besides Latin-1, which the standard fonts' encoding covers.
const CP1252_EXTRAS = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

/** The text with what the standard fonts cannot draw replaced, and line breaks made into spaces. */
export function drawable(text: string): string {
  let out = '';
  for (const ch of text.replace(/[\r\n\t]+/g, ' ')) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '−') out += '-';
    else if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff) || CP1252_EXTRAS.has(ch)) out += ch;
    else out += '?';
  }
  return out;
}

interface Measure {
  widthOfTextAtSize(text: string, size: number): number;
}

/** Breaks text into lines no wider than `width`; a word longer than a line is split. */
export function wrap(text: string, font: Measure, size: number, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  for (const word of text.split(' ')) {
    const candidate = current ? `${current} ${word}` : word;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = '';
    let rest = word;
    while (rest && !fits(rest)) {
      let cut = rest.length - 1;
      while (cut > 1 && !fits(rest.slice(0, cut))) cut--;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    current = rest;
  }
  if (current || lines.length === 0) lines.push(current);
  return lines;
}

/** An SVG path for a rectangle with rounded corners, its top-left corner at 0,0. */
function roundedRect(width: number, height: number, radius: number): string {
  const r = Math.min(radius, width / 2, height / 2);
  return `M ${r} 0 H ${width - r} A ${r} ${r} 0 0 1 ${width} ${r} V ${height - r} A ${r} ${r} 0 0 1 ${width - r} ${height} H ${r} A ${r} ${r} 0 0 1 0 ${height - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
}

interface Kit {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  mono: PDFFont;
  colour: Record<keyof typeof COLOURS, RGB>;
}

/** One block measured: the space above it, its height, and how to draw it from its top edge. */
interface Laid {
  before: number;
  height: number;
  keepWithNext: boolean;
  draw: (page: PDFPage, top: number) => void;
}

/** Draws text with its top (not its baseline) at `top`. */
function text(page: PDFPage, value: string, x: number, top: number, font: PDFFont, size: number, color: RGB): void {
  page.drawText(value, { x, y: top - size * 0.76, size, font, color });
}

function box(page: PDFPage, x: number, top: number, width: number, height: number, radius: number, color: RGB): void {
  page.drawSvgPath(roundedRect(width, height, radius), { x, y: top, color });
}

function pillWidth(label: string, font: PDFFont, size: number): number {
  return font.widthOfTextAtSize(label, size) + size * 1.3;
}

/** A rounded label; returns its width. Its height is `size * 1.9`. */
function pill(page: PDFPage, label: string, x: number, top: number, font: PDFFont, size: number, fg: RGB, bg: RGB): number {
  const width = pillWidth(label, font, size);
  const height = size * 1.9;
  box(page, x, top, width, height, height / 2, bg);
  text(page, label, x + size * 0.65, top - (height - size) / 2 - size * 0.06, font, size, fg);
  return width;
}

function logo(page: PDFPage, x: number, top: number, height: number, color: RGB): void {
  const scale = height / LOGO_SIZE.height;
  for (const d of LOGO_SOLID) page.drawSvgPath(d, { x, y: top, scale, color });
  for (const d of LOGO_FADED) page.drawSvgPath(d, { x, y: top, scale, color, opacity: 0.5 });
}

function lay(block: Block, kit: Kit): Laid {
  const { regular, bold, italic, mono, colour } = kit;
  switch (block.kind) {
    case 'header': {
      const range = drawable(block.range);
      const scope = drawable(block.scope);
      return {
        before: 0,
        height: 112,
        keepWithNext: true,
        draw: (page, top) => {
          logo(page, MARGIN.side, top, 20, colour.logo);
          text(page, 'Prodometer', MARGIN.side + 25, top - 5, bold, 11, colour.text);
          text(page, drawable(block.title), MARGIN.side, top - 44, bold, 26, colour.text);
          text(page, range, MARGIN.side, top - 78, regular, 13, colour.secondary);
          text(page, scope, MARGIN.side, top - 98, regular, 10, colour.tertiary);
        },
      };
    }
    case 'stats': {
      const gap = 10;
      const tileWidth = (WIDTH - gap * (block.items.length - 1)) / block.items.length;
      return {
        before: 20,
        height: 64,
        keepWithNext: false,
        draw: (page, top) => {
          block.items.forEach((item, i) => {
            const x = MARGIN.side + i * (tileWidth + gap);
            box(page, x, top, tileWidth, 64, 12, colour.tile);
            text(page, String(item.value), x + 14, top - 13, bold, 24, colour.text);
            const label = wrap(drawable(item.label), regular, 8.5, tileWidth - 28)[0] ?? '';
            text(page, label, x + 14, top - 44, regular, 8.5, colour.secondary);
          });
        },
      };
    }
    case 'project': {
      const key = drawable(block.key);
      const tags = pillWidth(key, mono, 8) + (block.archived ? pillWidth('Archived', regular, 8) + 6 : 0) + 10;
      const lines = wrap(drawable(block.name), bold, 17, WIDTH - tags);
      const height = lines.length * 21;
      return {
        before: 34,
        height,
        keepWithNext: true,
        draw: (page, top) => {
          lines.forEach((line, i) => text(page, line, MARGIN.side, top - i * 21, bold, 17, colour.text));
          const last = lines[lines.length - 1] ?? '';
          let x = MARGIN.side + bold.widthOfTextAtSize(last, 17) + 10;
          const pillTop = top - (lines.length - 1) * 21 - 1.5;
          x += pill(page, key, x, pillTop, mono, 8, colour.secondary, colour.pill) + 6;
          if (block.archived) pill(page, 'Archived', x, pillTop, regular, 8, colour.secondary, colour.pill);
        },
      };
    }
    case 'progress': {
      const barWidth = 150;
      const figure = block.percent === null ? 'Not measured' : `${block.percent}%`;
      const textX = MARGIN.side + (block.percent === null ? 0 : barWidth + 12);
      const basisX = textX + bold.widthOfTextAtSize(figure, 10) + 8;
      const lines = wrap(drawable(block.basis), regular, 9.5, RIGHT - basisX);
      return {
        before: 8,
        height: Math.max(14, lines.length * 13),
        keepWithNext: true,
        draw: (page, top) => {
          if (block.percent !== null) {
            box(page, MARGIN.side, top - 4, barWidth, 6, 3, colour.track);
            const filled = (barWidth * Math.min(100, Math.max(0, block.percent))) / 100;
            if (filled > 0) box(page, MARGIN.side, top - 4, Math.max(6, filled), 6, 3, colour.accent);
          }
          text(page, figure, textX, top - 1, bold, 10, colour.text);
          lines.forEach((line, i) => text(page, line, basisX, top - 1.5 - i * 13, regular, 9.5, colour.tertiary));
        },
      };
    }
    case 'heading':
      return {
        before: 20,
        height: 15,
        keepWithNext: true,
        draw: (page, top) => text(page, drawable(block.text.toUpperCase()), MARGIN.side, top, bold, 8, colour.tertiary),
      };
    case 'repository': {
      const font = block.unattached ? italic : bold;
      const name = drawable(block.name);
      const url = block.url ? drawable(block.url) : null;
      const nameWidth = font.widthOfTextAtSize(name, 10.5);
      const urlInline = url !== null && nameWidth + 10 + regular.widthOfTextAtSize(url, 8.5) <= WIDTH;
      return {
        before: 10,
        height: url && !urlInline ? 27 : 14,
        keepWithNext: true,
        draw: (page, top) => {
          text(page, name, MARGIN.side, top, font, 10.5, block.unattached ? colour.secondary : colour.text);
          if (url) text(page, url, urlInline ? MARGIN.side + nameWidth + 10 : MARGIN.side, urlInline ? top - 1.8 : top - 15, regular, 8.5, colour.tertiary);
        },
      };
    }
    case 'milestone':
    case 'task': {
      const date = drawable(block.date);
      const dateWidth = regular.widthOfTextAtSize(date, 9);
      const reopenedWidth = block.reopened ? pillWidth('Reopened since', regular, 7.5) + 8 : 0;
      const id = block.kind === 'task' ? drawable(block.id) : null;
      const idWidth = id ? pillWidth(id, mono, 8) : 0;
      const titleX = ROW_X + (id ? Math.max(ID_COLUMN, idWidth + 8) : 16);
      const lines = wrap(drawable(block.title), regular, 10, RIGHT - titleX - dateWidth - reopenedWidth - 14);
      return {
        before: 6,
        height: Math.max(15, lines.length * 13.5),
        keepWithNext: false,
        draw: (page, top) => {
          if (id) pill(page, id, ROW_X, top + 1.6, mono, 8, colour.secondary, colour.pill);
          else page.drawCircle({ x: ROW_X + 4, y: top - 4, size: 3, color: colour.accent });
          lines.forEach((line, i) => text(page, line, titleX, top - i * 13.5, regular, 10, colour.text));
          text(page, date, RIGHT - dateWidth, top - 1, regular, 9, colour.tertiary);
          if (block.reopened) pill(page, 'Reopened since', RIGHT - dateWidth - reopenedWidth, top + 1, regular, 7.5, colour.attention, colour.attentionSoft);
        },
      };
    }
    case 'link': {
      const x = ROW_X + ID_COLUMN;
      const label = `${block.label} `;
      const code = block.code ? `${drawable(block.code)} ` : '';
      const textX = x + regular.widthOfTextAtSize(label, 8) + mono.widthOfTextAtSize(code, 8);
      const lines = block.text ? wrap(drawable(block.text), regular, 8.5, RIGHT - textX) : [];
      return {
        before: 3,
        height: Math.max(1, lines.length) * 11.5,
        keepWithNext: false,
        draw: (page, top) => {
          text(page, label, x, top - 0.5, regular, 8, colour.tertiary);
          if (code) text(page, code, x + regular.widthOfTextAtSize(label, 8), top - 0.5, mono, 8, colour.secondary);
          lines.forEach((line, i) => text(page, line, textX, top - i * 11.5, regular, 8.5, colour.secondary));
        },
      };
    }
    case 'note': {
      const lines = wrap(drawable(block.text), italic, 9, RIGHT - ROW_X);
      return {
        before: 5,
        height: lines.length * 12,
        keepWithNext: false,
        draw: (page, top) => lines.forEach((line, i) => text(page, line, ROW_X, top - i * 12, italic, 9, colour.tertiary)),
      };
    }
    case 'count': {
      const value = String(block.value);
      const valueWidth = Math.max(24, pillWidth(value, bold, 9));
      return {
        before: 5,
        height: 16,
        keepWithNext: false,
        draw: (page, top) => {
          box(page, ROW_X, top + 1, valueWidth, 17, 8.5, colour.tile);
          text(page, value, ROW_X + (valueWidth - bold.widthOfTextAtSize(value, 9)) / 2, top - 3.2, bold, 9, colour.text);
          text(page, drawable(block.label), ROW_X + valueWidth + 10, top - 2.5, regular, 10, colour.text);
        },
      };
    }
  }
}

export async function renderReportPdf(blocks: Block[], footer: string, title: string): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(drawable(title));
  doc.setCreator('Prodometer');
  doc.setProducer('Prodometer');
  const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  const kit: Kit = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    mono: await doc.embedFont(StandardFonts.Courier),
    colour: Object.fromEntries(Object.entries(COLOURS).map(([k, v]) => [k, hex(v)])) as Kit['colour'],
  };

  // A heading, a project's name or a repository is kept with what follows it, and a task
  // with its links.
  const laid = blocks.map((block, i) => {
    const one = lay(block, kit);
    return blocks[i + 1]?.kind === 'link' ? { ...one, keepWithNext: true } : one;
  });
  const pageTop = PAGE.height - MARGIN.top;
  let page = doc.addPage([PAGE.width, PAGE.height]);
  let y = pageTop;
  laid.forEach((block, index) => {
    const atTop = y === pageTop;
    let needed = (atTop ? 0 : block.before) + block.height;
    for (let i = index; laid[i]?.keepWithNext && laid[i + 1] && i < index + 8; i++) {
      const next = laid[i + 1] as Laid;
      needed += next.before + next.height;
    }
    if (!atTop && y - needed < MARGIN.bottom) {
      page = doc.addPage([PAGE.width, PAGE.height]);
      y = pageTop;
    } else if (!atTop) {
      y -= block.before;
    }
    block.draw(page, y);
    y -= block.height;
  });

  const pages = doc.getPages();
  const footerText = drawable(footer);
  pages.forEach((p, i) => {
    const top = MARGIN.bottom / 2 + 4;
    logo(p, MARGIN.side, top + 1.5, 9, kit.colour.tertiary);
    text(p, footerText, MARGIN.side + 13, top, kit.regular, 8, kit.colour.tertiary);
    const number = `Page ${i + 1} of ${pages.length}`;
    text(p, number, RIGHT - kit.regular.widthOfTextAtSize(number, 8), top, kit.regular, 8, kit.colour.tertiary);
  });
  return doc.save();
}
