import { Parser } from 'htmlparser2';
import type { DocumentOutline, Section } from './types';
import { slugify } from './markdown';

/**
 * HTML outline extraction using a real tokenizer.
 *
 * HTML must not be sectioned by regular expression: `<h2>` inside a comment, a
 * `<pre>` block, or an attribute value all defeat a pattern match, and a wrong
 * offset here means corrupting the document on replace. htmlparser2 is already in
 * the dependency tree via sanitize-html, so this costs nothing at install or
 * bundle time.
 *
 * A section ends at the next heading of equal or lower level - but never beyond
 * the element its heading is in, and never inside another element. Without the
 * first rule the last section of a page would contain `</main></body></html>`;
 * without the second a section would swallow the `<section>` tag of its
 * neighbour. Either way a rewrite would delete markup that is not text.
 */

const HEADING = /^h([1-6])$/i;

/** A section while the parser is still inside it. */
interface OpenSection {
  section: Section;
  /** How many elements were open around the heading. */
  depth: number;
}

interface OpenHeading {
  level: number;
  start: number;
  depth: number;
  text: string[];
}

/** Scan HTML for headings and the ranges that belong to them. */
function scanSections(html: string): Section[] {
  const found: Section[] = [];
  /** Offsets of the opening tags of all elements around the current position. */
  const around: number[] = [];
  let open: OpenSection[] = [];
  let heading: OpenHeading | undefined;

  /** Where the element starts that holds the current position, seen from `depth`. */
  const boundary = (depth: number, fallback: number): number => around[depth] ?? fallback;

  const startHeading = (level: number, start: number): void => {
    heading = { level, start, depth: around.length, text: [] };
    open = open.filter((entry) => {
      const limit = boundary(entry.depth, start);
      entry.section.ownEnd = Math.min(entry.section.ownEnd, limit);
      if (level > entry.section.level) return true;
      entry.section.end = limit;
      return false;
    });
  };

  const parser = new Parser(
    {
      onopentagname(name) {
        const match = HEADING.exec(name);
        if (match?.[1] && !heading) startHeading(Number(match[1]), parser.startIndex);
        around.push(parser.startIndex);
      },
      ontext(text) {
        heading?.text.push(text);
      },
      onclosetag(name) {
        around.pop();
        const depth = around.length;

        if (heading && depth === heading.depth && HEADING.test(name)) {
          const section: Section = {
            level: heading.level,
            title: heading.text.join('').replace(/\s+/g, ' ').trim(),
            slug: '',
            headingStart: heading.start,
            // endIndex points at '>' of the closing tag.
            bodyStart: Math.min(parser.endIndex + 1, html.length),
            end: html.length,
            ownEnd: html.length,
            path: [],
            children: []
          };
          found.push(section);
          open.push({ section, depth });
          heading = undefined;
          return;
        }

        // The element around a heading closes, and with it the section ends.
        const closing = Math.min(parser.startIndex, html.length);
        open = open.filter((entry) => {
          if (entry.depth <= depth) return true;
          // `<header><h1>Title</h1></header>`: the element holds nothing but the
          // heading, so what follows it is the text of the section.
          if (html.slice(entry.section.bodyStart, closing).trim() === '') {
            entry.section.bodyStart = Math.min(parser.endIndex + 1, html.length);
            entry.depth = depth;
            return true;
          }
          entry.section.end = Math.max(entry.section.bodyStart, closing);
          entry.section.ownEnd = Math.min(entry.section.ownEnd, entry.section.end);
          return false;
        });
      }
    },
    { decodeEntities: true, recognizeSelfClosing: true }
  );

  parser.write(html);
  parser.end();

  return found;
}

/** Parse an HTML document or fragment into a section tree with source ranges. */
export function parseHtmlOutline(source: string): DocumentOutline {
  const flat = scanSections(source);
  const seen = new Map<string, number>();
  const roots: Section[] = [];
  const stack: Section[] = [];

  for (const section of flat) {
    const base = slugify(section.title);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    section.slug = count === 0 ? base : `${base}-${count}`;

    for (let top = stack[stack.length - 1]; top; top = stack[stack.length - 1]) {
      if (top.level < section.level && section.headingStart < top.end) break;
      stack.pop();
    }
    const parent = stack[stack.length - 1];
    section.path = parent ? [...parent.path, parent.title] : [];
    if (parent) parent.children.push(section);
    else roots.push(section);
    stack.push(section);
  }

  const firstStart = flat[0]?.headingStart ?? source.length;
  return {
    sections: roots,
    flat,
    preamble: { start: 0, end: firstStart, text: source.slice(0, firstStart) },
    source
  };
}
