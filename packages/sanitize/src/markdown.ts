/**
 * Deterministic Markdown normalization and a tiny lint pass. Pure and
 * dependency-free: DocForge only needs stable, predictable cleanup, not a full
 * CommonMark linter.
 */

/**
 * One line without spaces and tabs at its end, cut in one pass from the end. Two
 * spaces before another line of the same paragraph are a line break in Markdown,
 * so those stay.
 */
function tidyLineEnd(lines: readonly string[], index: number): string {
  const line = lines[index] ?? '';
  let end = line.length;
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
  const text = line.slice(0, end);
  const lineBreak =
    text !== '' &&
    line.startsWith('  ', end) &&
    !/^ {0,3}#{1,6}\s/.test(text) &&
    (lines[index + 1] ?? '').trim() !== '';
  return lineBreak ? `${text}  ` : text;
}

/**
 * Which lines are code: everything from an opening fence to its closing fence. A
 * `#` there is a comment, a tab has a meaning, and an empty line was put there on
 * purpose, so nothing may "tidy" these lines.
 */
export function codeLines(lines: readonly string[]): boolean[] {
  let fence: string | undefined;
  return lines.map((line) => {
    if (fence !== undefined) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = undefined;
      return true;
    }
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    // The info string of a backtick fence has no backtick; otherwise it is text.
    if (!open?.[1] || (open[1][0] === '`' && open[2]?.includes('`'))) return false;
    fence = open[1];
    return true;
  });
}

/**
 * Normalize Markdown: tidy line ends, one empty line between blocks, a space after
 * the hashes of a heading, one newline at the end. Code blocks stay as they are.
 */
export function normalizeMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const isCode = codeLines(lines);
  const out: string[] = [];
  lines.forEach((line, index) => {
    if (isCode[index]) {
      out.push(line);
      return;
    }
    const tidy = tidyLineEnd(lines, index).replace(/^(#{2,6})(?=[^#\s!])/, '$1 ');
    const afterEmpty = out[out.length - 1] === '' && !isCode[index - 1];
    if (tidy !== '' || !afterEmpty) out.push(tidy);
  });
  return `${out.join('\n').replace(/\n+$/g, '')}\n`;
}

/** Turn every top-level heading after the first into one of the second level. */
export function demoteExtraH1(markdown: string): string {
  const lines = markdown.split('\n');
  const isCode = codeLines(lines);
  let seen = false;
  return lines
    .map((line, index) => {
      if (isCode[index] || !H1.test(line)) return line;
      if (seen) return `#${line}`;
      seen = true;
      return line;
    })
    .join('\n');
}

const H1 = /^#\s/;

export interface MarkdownLintIssue {
  rule: string;
  message: string;
}

/** Report a small set of structural issues used by the validation/repair loop. */
export function lintMarkdown(markdown: string): MarkdownLintIssue[] {
  const issues: MarkdownLintIssue[] = [];
  const lines = markdown.split('\n');
  const isCode = codeLines(lines);

  const h1Count = lines.filter((line, index) => !isCode[index] && H1.test(line)).length;
  if (h1Count === 0) {
    issues.push({ rule: 'require-h1', message: 'Document has no top-level (#) heading.' });
  }
  if (h1Count > 1) {
    issues.push({ rule: 'single-h1', message: `Document has ${h1Count} top-level headings; expected 1.` });
  }
  if (lines.some((line, index) => !isCode[index] && tidyLineEnd(lines, index) !== line)) {
    issues.push({ rule: 'no-trailing-spaces', message: 'Document contains trailing whitespace.' });
  }
  return issues;
}

/** Convenience: true when the Markdown passes {@link lintMarkdown}. */
export function isMarkdownClean(markdown: string): boolean {
  return lintMarkdown(markdown).length === 0;
}
