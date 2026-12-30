/**
 * A small line differ shared by every surface that asks the user to approve a
 * change: CLI overwrite prompts, selection rewrites, and section regeneration.
 *
 * This was previously inlined in the CLI with picocolors baked in, which meant
 * the extension could not reuse it. Colour is now the caller's business - the
 * data model here is plain, so a terminal, a webview, and a test can each render
 * it however they like.
 */

export type DiffOp = 'equal' | 'add' | 'remove';

export interface DiffLine {
  op: DiffOp;
  text: string;
  /** 1-based line number in the original, when the line exists there. */
  oldLine?: number;
  /** 1-based line number in the replacement, when the line exists there. */
  newLine?: number;
}

export interface DiffStats {
  added: number;
  removed: number;
  unchanged: number;
}

/** Above this many comparisons an exact diff costs more memory than it is worth. */
const EXACT_LIMIT = 4_000_000;

/** Pairs of equal lines `[old, new]`, in order, by longest common subsequence. */
function exactMatches(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const width = b.length + 1;
  // One flat array: a document of 2,000 lines needs 16 MB instead of 100.
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    }
  }
  const pairs: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) i++;
    else j++;
  }
  return pairs;
}

/**
 * Lines that occur exactly once on both sides, in an order both sides share.
 * They cut a large document into parts that are small enough to compare exactly.
 */
function anchors(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const once = (lines: readonly string[]): Map<string, number> => {
    const at = new Map<string, number>();
    lines.forEach((line, i) => at.set(line, at.has(line) ? -1 : i));
    return at;
  };
  const inOld = once(a);
  const inNew = once(b);
  const pairs: Array<[number, number]> = [];
  for (const [line, i] of inOld) {
    const j = inNew.get(line);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
  }

  // Longest increasing subsequence of the new positions (patience sorting).
  const piles: number[] = [];
  const previous = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(([, j], index) => {
    let low = 0;
    let high = piles.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pairs[piles[middle]!]![1] < j) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[index] = piles[low - 1]!;
    piles[low] = index;
  });
  const chain: Array<[number, number]> = [];
  for (let at = piles[piles.length - 1] ?? -1; at >= 0; at = previous[at]!) chain.push(pairs[at]!);
  return chain.reverse();
}

/** Equal lines of two texts, exact where that is affordable. */
function matchingLines(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++;
  }
  const oldPart = a.slice(head, a.length - tail);
  const newPart = b.slice(head, b.length - tail);

  let middle: Array<[number, number]>;
  if (oldPart.length * newPart.length <= EXACT_LIMIT) {
    middle = exactMatches(oldPart, newPart);
  } else {
    middle = [];
    let i = 0;
    let j = 0;
    const cuts = anchors(oldPart, newPart);
    for (const [cutOld, cutNew] of [...cuts, [oldPart.length, newPart.length] as const]) {
      const left = oldPart.slice(i, cutOld);
      const right = newPart.slice(j, cutNew);
      // Two large parts without a common unique line are simply different.
      if (left.length * right.length <= EXACT_LIMIT) {
        for (const [x, y] of exactMatches(left, right)) middle.push([i + x, j + y]);
      }
      if (cutOld < oldPart.length && cutNew < newPart.length) middle.push([cutOld, cutNew]);
      i = cutOld + 1;
      j = cutNew + 1;
    }
  }

  const pairs: Array<[number, number]> = [];
  for (let k = 0; k < head; k++) pairs.push([k, k]);
  for (const [x, y] of middle) pairs.push([head + x, head + y]);
  for (let k = tail; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

/**
 * Compare two texts line by line.
 *
 * What is the same at the beginning and the end is skipped, the rest is compared
 * exactly, and only very large rewrites are first cut into parts at lines that
 * occur once. A person approving a change sees a minimal diff, and a document of
 * a hundred thousand lines does not stop the editor.
 */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split('\n');
  const b = newText.split('\n');
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  const upTo = (oldEnd: number, newEnd: number): void => {
    while (i < oldEnd) out.push({ op: 'remove', text: a[i] ?? '', oldLine: ++i });
    while (j < newEnd) out.push({ op: 'add', text: b[j] ?? '', newLine: ++j });
  };
  for (const [x, y] of matchingLines(a, b)) {
    upTo(x, y);
    out.push({ op: 'equal', text: a[x] ?? '', oldLine: ++i, newLine: ++j });
  }
  upTo(a.length, b.length);
  return out;
}

/** Count changed and unchanged lines. */
export function diffStats(lines: readonly DiffLine[]): DiffStats {
  const stats: DiffStats = { added: 0, removed: 0, unchanged: 0 };
  for (const line of lines) {
    if (line.op === 'add') stats.added += 1;
    else if (line.op === 'remove') stats.removed += 1;
    else stats.unchanged += 1;
  }
  return stats;
}

/** True when the two texts are identical. */
export function isUnchanged(oldText: string, newText: string): boolean {
  return oldText === newText;
}

export interface FormatOptions {
  /** Lines of unchanged context to keep around each change. Default 3. */
  context?: number;
  /** Render every line, ignoring `context`. Default false. */
  full?: boolean;
  /** Per-op decoration, e.g. terminal colour. Defaults to the identity. */
  decorate?: (line: DiffLine, rendered: string) => string;
}

/**
 * Render a diff as unified-style text with `+`/`-`/space prefixes, collapsing
 * long unchanged runs into `@@ … @@` markers so a large document does not bury
 * a two-line change.
 */
export function formatDiff(lines: readonly DiffLine[], options: FormatOptions = {}): string {
  const context = options.context ?? 3;
  const decorate = options.decorate ?? ((_l, rendered): string => rendered);

  const keep = new Set<number>();
  if (options.full) {
    lines.forEach((_l, i) => keep.add(i));
  } else {
    lines.forEach((line, i) => {
      if (line.op === 'equal') return;
      for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) {
        keep.add(k);
      }
    });
  }

  const out: string[] = [];
  let skipping = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (!keep.has(i)) {
      if (!skipping) {
        out.push('@@ …  @@');
        skipping = true;
      }
      continue;
    }
    skipping = false;
    const prefix = line.op === 'add' ? '+ ' : line.op === 'remove' ? '- ' : '  ';
    out.push(decorate(line, `${prefix}${line.text}`));
  }
  return out.join('\n');
}

/** Convenience: diff and format in one call. */
export function formatTextDiff(
  oldText: string,
  newText: string,
  options?: FormatOptions
): string {
  return formatDiff(diffLines(oldText, newText), options);
}

/** A one-line summary such as "+4 −2". */
export function summarizeDiff(lines: readonly DiffLine[]): string {
  const { added, removed } = diffStats(lines);
  if (added === 0 && removed === 0) return 'no changes';
  return `+${added} −${removed}`;
}
