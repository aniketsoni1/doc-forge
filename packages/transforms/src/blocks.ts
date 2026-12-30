/**
 * Just enough Markdown structure for the offline transforms.
 *
 * Splitting on blank lines is not enough: a code block with an empty line in it
 * looks like two paragraphs, and a transform that then "improves" the halves
 * writes headings and bullets into somebody's source code. This splits a text
 * into the blocks a reader sees, and remembers the exact text between them, so
 * that whatever a transform does not touch comes back byte for byte.
 */

export type BlockKind = 'prose' | 'list' | 'heading' | 'code' | 'table' | 'quote' | 'other';

export interface Block {
  kind: BlockKind;
  text: string;
  /** Exactly what stood between the previous block and this one. */
  before: string;
}

export const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const UNDERLINE = /^ {0,3}(?:=+|-{2,})\s*$/;
const RULE = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;
const HTML = /^ {0,3}<(?:[A-Za-z][\w-]*[\s/>]|\/|!--)/;
const DEFINITION = /^ {0,3}\[[^\]]+\]:\s/;

export function splitBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  const isBlank = (line: string | undefined): boolean => (line ?? '').trim() === '';

  let i = 0;
  let gapStart = 0;
  const take = (kind: BlockKind, end: number): void => {
    // The line break that ends the previous block belongs to the gap.
    const gap = lines.slice(gapStart, i).join('\n');
    const before = blocks.length === 0 ? (i > 0 ? `${gap}\n` : '') : `\n${gap}${i > gapStart ? '\n' : ''}`;
    blocks.push({ kind, text: lines.slice(i, end).join('\n'), before });
    i = end;
    gapStart = end;
  };
  /** First line at or after `from` that is blank or matches one of the stops. */
  const until = (from: number, ...stops: RegExp[]): number => {
    let end = from;
    while (end < lines.length && !isBlank(lines[end])) {
      const line = lines[end] ?? '';
      if (stops.some((stop) => stop.test(line))) break;
      end += 1;
    }
    return end;
  };

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (isBlank(line)) {
      i += 1;
      continue;
    }

    // YAML front matter.
    if (i === 0 && line.trim() === '---') {
      const close = lines.findIndex((l, index) => index > 0 && l.trim() === '---');
      if (close > 0) {
        take('other', close + 1);
        continue;
      }
    }

    const fence = FENCE.exec(line)?.[1];
    if (fence) {
      // A fence closes with the same character, at least as many times. An
      // unclosed fence runs to the end, exactly as a Markdown renderer reads it.
      const close = new RegExp(`^ {0,3}\\${fence[0] ?? '`'}{${fence.length},}\\s*$`);
      let end = i + 1;
      while (end < lines.length && !close.test(lines[end] ?? '')) end += 1;
      take('code', Math.min(lines.length, end + 1));
      continue;
    }
    if (HEADING.test(line)) {
      take('heading', i + 1);
      continue;
    }
    if (RULE.test(line)) {
      take('other', i + 1);
      continue;
    }
    if (line.includes('|') && TABLE_DELIMITER.test(lines[i + 1] ?? '')) {
      let end = i + 2;
      while (end < lines.length && (lines[end] ?? '').includes('|')) end += 1;
      take('table', end);
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      take('quote', until(i + 1, FENCE, HEADING));
      continue;
    }
    if (LIST_ITEM.test(line)) {
      let end = i + 1;
      while (end < lines.length) {
        const next = lines[end] ?? '';
        if (isBlank(next)) {
          // A blank line stays inside the list when the list goes on after it.
          const after = lines[end + 1] ?? '';
          if (LIST_ITEM.test(after) || (/^(?: {2,}|\t)/.test(after) && !isBlank(after))) {
            end += 1;
            continue;
          }
          break;
        }
        if (FENCE.test(next) || HEADING.test(next)) break;
        end += 1;
      }
      take('list', end);
      continue;
    }
    if (/^(?: {4}|\t)/.test(line)) {
      take('code', until(i + 1));
      continue;
    }
    if (HTML.test(line) || DEFINITION.test(line)) {
      take('other', until(i + 1));
      continue;
    }

    const end = until(i + 1, FENCE, HEADING, LIST_ITEM, UNDERLINE, /^ {0,3}>/);
    // Text underlined with === or --- is a heading as well.
    if (UNDERLINE.test(lines[end] ?? '') && end < lines.length) take('heading', end + 1);
    else take('prose', end);
  }
  return blocks;
}

/** Put blocks back together. With unchanged blocks this is the original text. */
export function joinBlocks(blocks: readonly Block[]): string {
  return blocks.map((block) => block.before + block.text).join('');
}
