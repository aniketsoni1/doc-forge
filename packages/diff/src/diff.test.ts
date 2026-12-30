import { describe, expect, it } from 'vitest';
import { diffLines, diffStats, formatTextDiff, isUnchanged, summarizeDiff } from './index';

describe('diffLines', () => {
  it('reports every line equal for identical text', () => {
    const lines = diffLines('a\nb\nc', 'a\nb\nc');
    expect(lines.every((l) => l.op === 'equal')).toBe(true);
    expect(diffStats(lines)).toEqual({ added: 0, removed: 0, unchanged: 3 });
  });

  it('detects a single changed line', () => {
    const lines = diffLines('a\nb\nc', 'a\nB\nc');
    expect(lines.filter((l) => l.op === 'remove').map((l) => l.text)).toEqual(['b']);
    expect(lines.filter((l) => l.op === 'add').map((l) => l.text)).toEqual(['B']);
  });

  it('detects a pure insertion', () => {
    const lines = diffLines('a\nc', 'a\nb\nc');
    expect(diffStats(lines)).toEqual({ added: 1, removed: 0, unchanged: 2 });
  });

  it('detects a pure deletion', () => {
    const lines = diffLines('a\nb\nc', 'a\nc');
    expect(diffStats(lines)).toEqual({ added: 0, removed: 1, unchanged: 2 });
  });

  // An empty string splits to a single empty line, not to zero lines, so a
  // diff against "" removes that one blank line as well.
  it('handles an empty original', () => {
    expect(diffStats(diffLines('', 'a\nb'))).toEqual({ added: 2, removed: 1, unchanged: 0 });
  });

  it('handles an empty replacement', () => {
    expect(diffStats(diffLines('a\nb', ''))).toEqual({ added: 1, removed: 2, unchanged: 0 });
  });

  it('treats two empty strings as unchanged', () => {
    expect(diffStats(diffLines('', ''))).toEqual({ added: 0, removed: 0, unchanged: 1 });
  });

  it('finds a minimal diff rather than replacing wholesale', () => {
    // A naive differ would mark all six lines changed; LCS keeps the shared run.
    const lines = diffLines('1\n2\n3\n4', '1\n2\nX\n4');
    expect(diffStats(lines).unchanged).toBe(3);
  });

  it('tracks line numbers on both sides', () => {
    const lines = diffLines('a\nb', 'a\nB');
    const removed = lines.find((l) => l.op === 'remove');
    const added = lines.find((l) => l.op === 'add');
    expect(removed?.oldLine).toBe(2);
    expect(removed?.newLine).toBeUndefined();
    expect(added?.newLine).toBe(2);
    expect(added?.oldLine).toBeUndefined();
  });

  it('reconstructs the new text from equal + add lines', () => {
    const oldText = 'alpha\nbeta\ngamma';
    const newText = 'alpha\ndelta\ngamma\nepsilon';
    const rebuilt = diffLines(oldText, newText)
      .filter((l) => l.op !== 'remove')
      .map((l) => l.text)
      .join('\n');
    expect(rebuilt).toBe(newText);
  });

  it('reconstructs the old text from equal + remove lines', () => {
    const oldText = 'alpha\nbeta\ngamma';
    const newText = 'alpha\ndelta\ngamma\nepsilon';
    const rebuilt = diffLines(oldText, newText)
      .filter((l) => l.op !== 'add')
      .map((l) => l.text)
      .join('\n');
    expect(rebuilt).toBe(oldText);
  });
});

describe('formatDiff', () => {
  it('prefixes lines by operation', () => {
    const out = formatTextDiff('a\nb', 'a\nB', { full: true });
    expect(out).toContain('  a');
    expect(out).toContain('- b');
    expect(out).toContain('+ B');
  });

  it('collapses long unchanged runs', () => {
    const oldText = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
    const newText = oldText.replace('line 20', 'CHANGED');
    const out = formatTextDiff(oldText, newText, { context: 2 });

    expect(out).toContain('@@');
    expect(out).toContain('+ CHANGED');
    expect(out).toContain('- line 20');
    // Far-away context is elided rather than printed.
    expect(out).not.toContain('line 0');
    expect(out.split('\n').length).toBeLessThan(15);
  });

  it('keeps the requested amount of context', () => {
    const oldText = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
    const newText = oldText.replace('l10', 'X');
    const out = formatTextDiff(oldText, newText, { context: 1 });
    expect(out).toContain('  l9');
    expect(out).toContain('  l11');
    expect(out).not.toContain('  l8');
  });

  it('renders everything when full is set', () => {
    const oldText = Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n');
    const out = formatTextDiff(oldText, oldText, { full: true });
    expect(out.split('\n')).toHaveLength(30);
    expect(out).not.toContain('@@');
  });

  it('applies a decorator without changing the underlying text', () => {
    const out = formatTextDiff('a', 'b', {
      full: true,
      decorate: (line, rendered) => (line.op === 'add' ? `<${rendered}>` : rendered)
    });
    expect(out).toContain('<+ b>');
    expect(out).toContain('- a');
  });
});

describe('summaries', () => {
  it('summarises additions and removals', () => {
    expect(summarizeDiff(diffLines('a\nb', 'a\nB\nC'))).toBe('+2 −1');
  });

  it('says so when nothing changed', () => {
    expect(summarizeDiff(diffLines('same', 'same'))).toBe('no changes');
  });

  it('detects equality directly', () => {
    expect(isUnchanged('x', 'x')).toBe(true);
    expect(isUnchanged('x', 'y')).toBe(false);
  });
});

describe('large and random texts', () => {
  /** Small, repeatable random numbers, so that a failure can be run again. */
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const side = (lines: ReturnType<typeof diffLines>, drop: 'add' | 'remove'): string =>
    lines
      .filter((line) => line.op !== drop)
      .map((line) => line.text)
      .join('\n');

  /** The length of the longest common subsequence, the slow and obvious way. */
  function longest(a: string[], b: string[]): number {
    const row = new Array<number>(b.length + 1).fill(0);
    for (const x of a) {
      let diagonal = 0;
      b.forEach((y, j) => {
        const above = row[j + 1] ?? 0;
        row[j + 1] = x === y ? diagonal + 1 : Math.max(above, row[j] ?? 0);
        diagonal = above;
      });
    }
    return row[b.length] ?? 0;
  }

  it('always contains both texts, with correct line numbers, and is minimal', () => {
    const next = random(7);
    for (let round = 0; round < 300; round++) {
      const text = (): string =>
        Array.from({ length: Math.floor(next() * 12) }, () => 'abcd'[Math.floor(next() * 4)]).join('\n');
      const before = text();
      const after = text();
      const lines = diffLines(before, after);
      expect(side(lines, 'add')).toBe(before);
      expect(side(lines, 'remove')).toBe(after);
      expect(lines.filter((l) => l.op !== 'add').map((l) => l.oldLine)).toEqual(
        before.split('\n').map((_, i) => i + 1)
      );
      expect(lines.filter((l) => l.op !== 'remove').map((l) => l.newLine)).toEqual(
        after.split('\n').map((_, i) => i + 1)
      );
      expect(lines.filter((l) => l.op === 'equal')).toHaveLength(
        longest(before.split('\n'), after.split('\n'))
      );
    }
  });

  it('finds one change in a document of 100,000 lines without delay', () => {
    const lines = Array.from({ length: 100_000 }, (_, i) => `line ${i % 500}`);
    const before = lines.join('\n');
    lines[50_000] = 'changed';
    const started = Date.now();
    const result = diffLines(before, lines.join('\n'));
    expect(result.filter((line) => line.op !== 'equal')).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('survives a large document that was rewritten completely', () => {
    const next = random(11);
    const before = Array.from({ length: 12_000 }, (_, i) => `old ${i}`);
    const after = Array.from({ length: 12_000 }, (_, i) => (next() < 0.1 ? `old ${i}` : `new ${i}`));
    const started = Date.now();
    const result = diffLines(before.join('\n'), after.join('\n'));
    expect(side(result, 'add')).toBe(before.join('\n'));
    expect(side(result, 'remove')).toBe(after.join('\n'));
    expect(result.filter((l) => l.op === 'equal').length).toBe(
      after.filter((line) => line.startsWith('old')).length
    );
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('does not run out of memory when nothing is alike', () => {
    const many = (word: string): string => Array.from({ length: 30_000 }, () => word).join('\n');
    const result = diffLines(many('a'), many('b'));
    expect(result).toHaveLength(60_000);
  });
});
