export interface MarkdownOutline {
  /** The first level-one heading, as plain text. */
  title: string | null;
  /** The first paragraph of running text, shortened. */
  summary: string | null;
  /** The level-two headings, in order (the first few). */
  headings: string[];
  /** Other Markdown files in the repository the file links to or names, repository-relative. */
  links: string[];
}

export function plainText(markdown: string): string;
export function resolveLink(from: string, target: string): string | null;
export function outline(text: string, path: string, known: Iterable<string>): MarkdownOutline;
