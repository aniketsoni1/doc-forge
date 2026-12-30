import { describe, expect, it } from 'vitest';
import { sanitizeDocumentHtml } from './html';
import { demoteExtraH1, isMarkdownClean, lintMarkdown, normalizeMarkdown } from './markdown';

describe('sanitizeDocumentHtml', () => {
  it('strips <script> tags', () => {
    const { html, removed } = sanitizeDocumentHtml('<p>ok</p><script>alert(1)</script>');
    expect(html).toBe('<p>ok</p>');
    expect(removed).toEqual(['<script>']);
  });

  it('strips inline event handlers', () => {
    const { html } = sanitizeDocumentHtml('<p onclick="steal()">hi</p>');
    expect(html).not.toContain('onclick');
    expect(html).toContain('hi');
  });

  it('drops javascript: hrefs but keeps safe ones', () => {
    expect(sanitizeDocumentHtml('<a href="javascript:alert(1)">x</a>').html).not.toContain('javascript:');
    expect(sanitizeDocumentHtml('<a href="https://x.dev">x</a>').html).toContain('href="https://x.dev"');
  });

  it('adds rel=noopener to target=_blank links', () => {
    const { html } = sanitizeDocumentHtml('<a href="https://x.dev" target="_blank">x</a>');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('reports no modification for already-clean fragments', () => {
    expect(sanitizeDocumentHtml('<p>clean</p>').removed).toEqual([]);
  });

  it('removes data: image sources', () => {
    const { html } = sanitizeDocumentHtml('<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="x" />');
    expect(html).not.toContain('data:');
  });
});

describe('normalizeMarkdown', () => {
  it('trims trailing whitespace and collapses blank runs', () => {
    expect(normalizeMarkdown('# Hi   \n\n\n\nbody')).toBe('# Hi\n\nbody\n');
  });

  it('adds a space after heading hashes', () => {
    expect(normalizeMarkdown('##Heading')).toBe('## Heading\n');
  });
});

describe('lintMarkdown', () => {
  it('flags a missing H1', () => {
    expect(lintMarkdown('no heading').some((i) => i.rule === 'require-h1')).toBe(true);
  });

  it('flags multiple H1s', () => {
    expect(lintMarkdown('# a\n# b').some((i) => i.rule === 'single-h1')).toBe(true);
  });

  it('passes a well-formed doc', () => {
    expect(isMarkdownClean('# Title\n\nSome body text.\n')).toBe(true);
  });
});

describe('line breaks in Markdown', () => {
  it('stay, while other spaces at the end of a line go', () => {
    const text = '# T  \n\nRoad 1  \nTown   \nword \ntab\t\n   \nend  \n';
    expect(normalizeMarkdown(text)).toBe('# T\n\nRoad 1  \nTown  \nword\ntab\n\nend\n');
    expect(isMarkdownClean(normalizeMarkdown(text))).toBe(true);
  });

  it('are tidied in linear time', () => {
    const started = Date.now();
    normalizeMarkdown(`${' '.repeat(300_000)}x`);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('code blocks', () => {
  const doc =
    '# Tool\n\nText.\n\n```sh\n#!/bin/sh\n# install\nmake  \n\n\n\n# done\n```\n\n~~~make\nall:\n\tgo build\n```\n~~~\n';

  it('stay as they are, to the last space', () => {
    expect(normalizeMarkdown(doc)).toBe(doc);
    expect(demoteExtraH1(doc)).toBe(doc);
  });

  it('do not make a document invalid', () => {
    expect(lintMarkdown(doc)).toEqual([]);
  });

  it('end where they end, and the text after them is tidied', () => {
    expect(normalizeMarkdown('```\n##x\n```\n##Next\n\n\n\nend\n')).toBe(
      '```\n##x\n```\n## Next\n\nend\n'
    );
    expect(lintMarkdown('# A\n\n```\n# no\n```\n\n# B\n').map((issue) => issue.rule)).toEqual(['single-h1']);
  });

  it('are not opened by a line with inline code', () => {
    expect(normalizeMarkdown('```a``` is code\n\n\n\nend\n')).toBe('```a``` is code\n\nend\n');
  });
});

describe('text that only looks like a heading', () => {
  it('does not become one', () => {
    expect(normalizeMarkdown('#1 reason\n')).toBe('#1 reason\n');
    expect(normalizeMarkdown('##Setup\n')).toBe('## Setup\n');
  });
});

describe('what is said about sanitized HTML', () => {
  const page =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>My Doc</title><style>p{}</style></head><body><main><h1>My Doc</h1><p>a<br>b &copy; <b>c</b></p><img src="https://a.example/x.png" alt="x"></main></body></html>';

  it('nothing, when only the frame of a page is gone', () => {
    const { html, removed } = sanitizeDocumentHtml(page);
    expect(removed).toEqual([]);
    // The title is not a line of the text.
    expect(html).toBe(
      '<main><h1>My Doc</h1><p>a<br />b © <b>c</b></p><img src="https://a.example/x.png" alt="x" /></main>'
    );
  });

  it('exactly what was taken out', () => {
    const { html, removed } = sanitizeDocumentHtml(
      '<p onclick="x()" style="color:red">a</p><iframe src="https://e.example"></iframe><a href=" java\nscript:alert(1)">l</a><img src="data:image/svg+xml,x"><form><input></form>'
    );
    expect(removed).toEqual([
      'event handlers',
      'inline styles',
      '<iframe>',
      'javascript: addresses',
      'data: addresses',
      '<form>',
      '<input>'
    ]);
    expect(html).not.toMatch(/onclick|iframe|javascript|data:|form|input/i);
  });
});
