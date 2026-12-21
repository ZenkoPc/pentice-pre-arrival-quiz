import { createHash } from 'node:crypto';

// Splits house rules into the sections the LLM is asked about. Same code for
// every building: only `## ` headings count, so bullets and prose both work.

export interface Section {
  /** Slug of the heading, e.g. `check-in-and-check-out`. */
  key: string;
  heading: string;
  /** The text under the heading, up to the next `## `. */
  body: string;
  /** sha256 of the heading and body, to tell when a section changed. */
  hash: string;
}

/** sha256 of the whole Markdown: the identity of a rules version. */
export function contentHash(markdown: string): string {
  return createHash('sha256').update(markdown).digest('hex');
}

// Linear on purpose: spaces and `\S` can't overlap, so there is no
// backtracking on a crafted line. Trailing spaces are trimmed in code.
const SECTION_HEADING = /^## +(\S.*)$/;

/**
 * One section per `## ` heading. A `###` heading stays inside its section,
 * the text before the first `##` (title, intro) is dropped, and a heading
 * with no text under it is skipped.
 */
export function splitSections(markdown: string): Section[] {
  const sections: Section[] = [];
  let heading: string | null = null;
  let lines: string[] = [];

  const close = (): void => {
    const body = lines.join('\n').trim();
    if (heading !== null && body !== '') {
      sections.push({
        key: slugify(heading),
        heading,
        body,
        hash: createHash('sha256')
          .update(`## ${heading}\n${body}`)
          .digest('hex'),
      });
    }
  };

  for (const line of markdown.split(/\r?\n/)) {
    const match = SECTION_HEADING.exec(line);
    if (match) {
      close();
      heading = match[1].trimEnd();
      lines = [];
    } else {
      lines.push(line);
    }
  }
  close();
  return sections;
}

function slugify(heading: string): string {
  return heading
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
