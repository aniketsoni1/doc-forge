import { LIST_ITEM as BULLET, joinBlocks, splitBlocks, type Block } from './blocks';

/**
 * Deterministic text manipulation.
 *
 * These are the transforms DocForge can honestly do without a model: they are
 * structural rather than semantic. Nothing here pretends to understand the
 * text - `bulletsToProse` rearranges punctuation, it does not rewrite meaning.
 * Keeping that line sharp is what lets the UI promise "works offline" for some
 * operations without overselling the rest.
 */

/** Split text into blank-line-separated blocks, preserving order. */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

/**
 * Split a paragraph into sentences.
 *
 * Abbreviation-aware enough to avoid the obvious embarrassments (e.g. "e.g.",
 * "Dr.", "vs."), which is the difference between a useful bullet list and a
 * shredded one.
 */
export function sentences(text: string): string[] {
  const ABBREVIATIONS = new Set([
    'e.g', 'i.e', 'etc', 'vs', 'cf', 'dr', 'mr', 'mrs', 'ms', 'prof', 'sr', 'jr',
    'st', 'no', 'fig', 'al', 'inc', 'ltd', 'co', 'approx'
  ]);

  const out: string[] = [];
  let current = '';

  const parts = text.replace(/\s+/g, ' ').trim().split(/([.!?]+\s+)/);
  for (let i = 0; i < parts.length; i += 2) {
    const body = parts[i] ?? '';
    const terminator = parts[i + 1] ?? '';
    current += body + terminator;

    const lastWord = body.split(/\s+/).pop()?.toLowerCase().replace(/[^a-z.]/g, '') ?? '';
    const isAbbrev = ABBREVIATIONS.has(lastWord.replace(/\.$/, ''));
    // A single capital letter before a dot is probably an initial.
    const isInitial = /\b[A-Z]$/.test(body);

    if (terminator && !isAbbrev && !isInitial) {
      out.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) out.push(current.trim());
  return out.filter(Boolean);
}

/** True when every non-empty line looks like a list item. */
export function isBulletList(text: string): boolean {
  const lines = text.split('\n').filter((l) => l.trim().length > 0);
  return lines.length > 0 && lines.every((l) => BULLET.test(l));
}

/**
 * Extract the item text from a bullet or numbered list. A line without a marker
 * continues the item above it, so wrapped items stay whole.
 */
export function bulletItems(text: string): string[] {
  const items: string[] = [];
  for (const line of text.split('\n')) {
    const item = BULLET.exec(line)?.[1]?.trim();
    if (item !== undefined) {
      items.push(item);
    } else if (items.length > 0 && line.trim()) {
      items[items.length - 1] = `${items[items.length - 1] ?? ''} ${line.trim()}`.trim();
    }
  }
  return items.filter(Boolean);
}

function ensureTerminated(text: string): string {
  const trimmed = text.trim().replace(/[;,]$/, '');
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function lowerFirst(text: string): string {
  // Leave acronyms and proper-noun-looking words alone.
  if (/^[A-Z]{2,}/.test(text)) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Turn prose into a bullet list, one bullet per sentence.
 *
 * Only paragraphs change. Headings, code, tables, quotes and existing lists stay
 * exactly as they are.
 */
export function proseToBullets(text: string): string {
  const out: Block[] = [];
  let previous: Block['kind'] | undefined;
  for (const block of splitBlocks(text)) {
    if (block.kind !== 'prose') {
      out.push(block);
      previous = block.kind;
      continue;
    }
    const items = sentences(block.text).map((s) => `- ${s.replace(/\s+/g, ' ').trim()}`);
    // Neighbouring paragraphs become one list instead of several short ones.
    const before = previous === 'prose' ? '\n' : block.before;
    out.push({ kind: 'list', text: items.join('\n'), before });
    previous = 'prose';
  }
  return joinBlocks(out).trim();
}

/** One list as a paragraph. */
function listToParagraph(list: string): string {
  const items = bulletItems(list);
  // A bullet is a fragment; promoted to a sentence it needs a capital.
  if (items.length === 1) return upperFirst(ensureTerminated(items[0] ?? ''));

  const body = items.slice(0, -1).map((i) => upperFirst(ensureTerminated(i)));
  const last = items[items.length - 1] ?? '';
  const lastSentence = `Finally, ${lowerFirst(ensureTerminated(last))}`;
  return [...body, lastSentence].join(' ');
}

/**
 * Turn bullet lists back into paragraphs.
 *
 * Joins items into flowing sentences with a light connective before the last
 * item, which reads better than a run of full stops. Everything around the lists
 * is kept.
 */
export function bulletsToProse(text: string): string {
  const blocks = splitBlocks(text).map((block) =>
    block.kind === 'list' && bulletItems(block.text).length > 0
      ? { ...block, kind: 'prose' as const, text: listToParagraph(block.text) }
      : block
  );
  return joinBlocks(blocks).trim();
}

/**
 * Insert headings above paragraphs, deriving each from the first few meaningful
 * words of the paragraph it introduces.
 */
export function addHeadings(text: string, level = 2): string {
  const hashes = '#'.repeat(Math.min(6, Math.max(1, level)));

  const STOP = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'for', 'to', 'of', 'in', 'on', 'with',
    'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were', 'be', 'been',
    'it', 'its', 'as', 'by', 'at', 'from', 'we', 'you', 'they'
  ]);

  const blocks = splitBlocks(text);
  const out = blocks.map((block, index) => {
    if (block.kind !== 'prose') return block;
    // The text right after a heading already has one; adding another would
    // orphan the first.
    if (blocks[index - 1]?.kind === 'heading') return block;
    const words = (sentences(block.text)[0] ?? block.text)
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w.toLowerCase()))
      .slice(0, 5);
    const title = words.length > 0 ? words.map(upperFirst).join(' ') : 'Section';
    return { ...block, text: `${hashes} ${title}\n\n${block.text}` };
  });
  return joinBlocks(out).trim();
}

/**
 * An extractive summary: the leading sentence of each paragraph, capped.
 *
 * Extractive rather than abstractive is the honest choice offline - it selects
 * existing sentences instead of inventing a synthesis it cannot actually
 * perform, so nothing in the output is text the author did not write. Headings,
 * code and tables are not sentences and are left out.
 */
export function executiveSummary(text: string, maxPoints = 5): string {
  const points = splitBlocks(text)
    .map((block) => {
      if (block.kind === 'list') return bulletItems(block.text)[0];
      if (block.kind === 'prose') return sentences(block.text)[0];
      return undefined;
    })
    .filter((s): s is string => Boolean(s))
    .slice(0, maxPoints);

  if (points.length === 0) return text.trim();
  return ['## Executive Summary', '', ...points.map((p) => `- ${ensureTerminated(p)}`)].join('\n');
}

/**
 * Collapse blank runs, drop trailing spaces and remove a stray space before
 * punctuation.
 *
 * Code stays untouched, and so do a two-space line break and a dot that starts a
 * word: "run ./build" and "the .env file" are not typing mistakes.
 */
export function tidyWhitespace(text: string): string {
  const tidyLine = (line: string): string =>
    line
      // Split out inline code so that only the text around it is changed.
      .split(/(`+[^`]*`+)/)
      .map((part, index) =>
        index % 2 === 1 ? part : part.replace(/(\S)[ \t]+([,.;:!?])(?=\s|$)/g, '$1$2')
      )
      .join('');

  return joinBlocks(
    splitBlocks(text).map((block) => {
      const before = block.before.replace(/[ \t]+(?=\n)/g, '').replace(/\n{3,}/g, '\n\n');
      if (block.kind === 'code' || block.kind === 'other') return { ...block, before };
      const lines = block.text.split('\n');
      const tidied = lines.map((line, index) => {
        const isBreak = / {2,}$/.test(line) && index < lines.length - 1;
        return tidyLine(line.replace(/[ \t]+$/, '')) + (isBreak ? '  ' : '');
      });
      return { ...block, before, text: tidied.join('\n') };
    })
  ).trim();
}
