import type { DocFormat } from '@dfg/core';

/** Things a reader would miss, and how to find them. */
interface Countable {
  one: string;
  many: string;
  count: (text: string) => number;
}

const matches = (pattern: RegExp) => (text: string): number => [...text.matchAll(pattern)].length;

const MARKDOWN: readonly Countable[] = [
  // Two fence lines make one block.
  { one: 'code block', many: 'code blocks', count: (t) => Math.floor(matches(/^ {0,3}(?:`{3,}|~{3,})/gm)(t) / 2) },
  { one: 'picture', many: 'pictures', count: matches(/!\[[^\]]*\]\([^)]+\)/g) },
  { one: 'table', many: 'tables', count: matches(/^ {0,3}\|?[ :|-]*-{3,}[ :|-]*\|[ :|-]*$/gm) }
];

const HTML: readonly Countable[] = [
  { one: 'code block', many: 'code blocks', count: matches(/<pre[\s>]/gi) },
  { one: 'picture', many: 'pictures', count: matches(/<img[\s>]/gi) },
  { one: 'table', many: 'tables', count: matches(/<table[\s>]/gi) }
];

const LINK: Readonly<Record<DocFormat, RegExp>> = {
  md: /(?<!!)\[[^\]]*\]\(\s*<?([^)\s>]+)/g,
  html: /<a\s[^>]*?href\s*=\s*["']([^"']+)["']/gi
};

const targets = (text: string, format: DocFormat): Set<string> =>
  new Set([...text.matchAll(LINK[format])].map((match) => match[1] ?? ''));

/**
 * What a rewritten text no longer contains.
 *
 * A diff shows every change, and that is the problem: between forty reworded
 * lines nobody notices that a command or a link is gone. So the things that are
 * hard to write again are counted and named.
 */
export function findLosses(before: string, after: string, format: DocFormat): string[] {
  const losses: string[] = [];
  for (const kind of format === 'html' ? HTML : MARKDOWN) {
    const missing = kind.count(before) - kind.count(after);
    if (missing > 0) losses.push(`${missing} ${missing === 1 ? kind.one : kind.many}`);
  }

  const now = targets(after, format);
  const gone = [...targets(before, format)].filter((target) => !now.has(target));
  if (gone.length > 0) {
    const named = gone.slice(0, 3).join(', ');
    losses.push(
      `${gone.length === 1 ? 'the link' : `${gone.length} links`} (${named}${gone.length > 3 ? ', …' : ''})`
    );
  }
  return losses;
}
