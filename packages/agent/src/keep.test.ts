import { describe, expect, it } from 'vitest';
import { findBySlug, parseOutline } from '@dfg/document-model';
import { MockGenerator } from '@dfg/testing';
import { getTransform } from '@dfg/transforms';
import { changeAroundKept, putBackKept, takeOutKept } from './keep';
import { findLosses } from './losses';
import { runTransform } from './edit';
import { regenerateSection } from './section';

const kept = '<!-- docforge:keep -->\n| Port | $1 |\n| --- | --- |\n| db | 5432 |\n<!-- /docforge:keep -->';
const ai = (content: string | ((prompt: string) => string)): MockGenerator =>
  new MockGenerator({
    id: 'ai',
    label: 'AI',
    requiresNetwork: true,
    content: typeof content === 'string' ? content : (spec) => content(spec.prompt)
  });

describe('docforge:keep', () => {
  it('takes parts out and puts them back unchanged', () => {
    const text = `Before.\n\n${kept}\n\nAfter.`;
    const out = takeOutKept(text);
    expect(out.text).toBe('Before.\n\nDOCFORGE-KEEP-1\n\nAfter.');
    expect(putBackKept(out.text, out.parts)).toBe(text);
  });

  it('protects everything up to the end when the end mark is missing', () => {
    const { text, parts } = takeOutKept('A\n<!-- docforge:keep -->\nB\n\nC');
    expect(text).toBe('A\nDOCFORGE-KEEP-1');
    expect(parts[0]).toContain('C');
  });

  it.each([
    ['is missing', 'A'],
    ['appears twice', 'DOCFORGE-KEEP-1 DOCFORGE-KEEP-1 DOCFORGE-KEEP-2'],
    ['is in another order', 'DOCFORGE-KEEP-2 DOCFORGE-KEEP-1'],
    ['was never there', 'DOCFORGE-KEEP-1 DOCFORGE-KEEP-2 DOCFORGE-KEEP-3']
  ])('refuses an answer in which a part %s', (_what, answer) => {
    expect(putBackKept(answer, ['x', 'y'])).toBeUndefined();
  });

  it('hides the part from the AI and leaves it in the document', async () => {
    const doc = `# G\n\n## Setup\n\nOld text.\n\n${kept}\n\nMore old text.\n\n## Next\n\nn\n`;
    const gen = ai('New text.\n\nDOCFORGE-KEEP-1\n\nMore new text.');
    const result = await regenerateSection({
      source: doc,
      section: findBySlug(parseOutline(doc, 'md'), 'setup')!,
      format: 'md',
      generators: [gen]
    });
    expect(gen.calls[0]?.prompt).not.toContain('5432');
    expect(result.document).toBe(
      `# G\n\n## Setup\n\nNew text.\n\n${kept}\n\nMore new text.\n\n## Next\n\nn\n`
    );
  });

  it('does not use an answer that lost the part', async () => {
    await expect(
      runTransform({
        transform: getTransform('make-concise')!,
        context: { selection: `Text.\n\n${kept}`, format: 'md' },
        generators: [ai('Short.')]
      })
    ).rejects.toMatchObject({
      code: 'no_generator',
      attempts: [expect.objectContaining({ fallbackReason: expect.stringContaining('docforge:keep') })]
    });
  });

  it('works for HTML, where the sanitizer removes comments', async () => {
    const html = '<p>Old.</p><!-- docforge:keep --><video src="a.mp4"></video><!-- /docforge:keep -->';
    const result = await runTransform({
      transform: getTransform('improve-clarity')!,
      context: { selection: html, format: 'html' },
      generators: [ai('<p onclick="x()">New.</p>DOCFORGE-KEEP-1')]
    });
    expect(result.text).toBe(
      '<p>New.</p><!-- docforge:keep --><video src="a.mp4"></video><!-- /docforge:keep -->'
    );
  });

  it('also holds for the offline transforms', async () => {
    const result = await runTransform({
      transform: getTransform('to-bullets')!,
      context: { selection: `One. Two.\n\n${kept}\n\nThree. Four.`, format: 'md' },
      generators: []
    });
    expect(result.text).toBe(`- One.\n- Two.\n\n${kept}\n\n- Three.\n- Four.`);
  });

  it('says so when there is nothing left to change', async () => {
    const gen = ai('x');
    await expect(
      runTransform({
        transform: getTransform('improve-clarity')!,
        context: { selection: kept, format: 'md' },
        generators: [gen]
      })
    ).rejects.toMatchObject({ code: 'all_kept' });
    expect(gen.calls).toHaveLength(0);
  });

  it('leaves a text without marks alone', () => {
    expect(takeOutKept('plain')).toEqual({ text: 'plain', parts: [] });
    expect(changeAroundKept(' a ', (piece) => piece.toUpperCase())).toBe(' A ');
  });
});

describe('what a rewrite lost', () => {
  const before =
    'See [docs](https://a.example) and [api](https://b.example/x).\n\n```sh\nnpm test\n```\n\n![logo](l.png)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';

  it('names code, pictures, tables and links', () => {
    expect(findLosses(before, 'See [docs](https://a.example).', 'md')).toEqual([
      '1 code block',
      '1 picture',
      '1 table',
      'the link (https://b.example/x)'
    ]);
  });

  it('is quiet when nothing is missing, and when something was added', () => {
    expect(findLosses(before, before, 'md')).toEqual([]);
    expect(findLosses('text', before, 'md')).toEqual([]);
  });

  it('understands HTML', () => {
    expect(
      findLosses('<pre>x</pre><a href="https://a.example">a</a>', '<p>x</p>', 'html')
    ).toEqual(['1 code block', 'the link (https://a.example)']);
  });

  it('is part of the result, so that it is shown before the change is applied', async () => {
    const result = await runTransform({
      transform: getTransform('improve-clarity')!,
      context: { selection: before, format: 'md' },
      generators: [ai('All gone.')]
    });
    expect(result.warnings.join(' ')).toContain('no longer has: 1 code block');
  });
});

describe('a selection that is a code block', () => {
  it('stays one', async () => {
    const code = '```js\nconst a = 1;\n```';
    const result = await runTransform({
      transform: getTransform('fix-grammar')!,
      context: { selection: code, format: 'md' },
      generators: [ai(code)]
    });
    expect(result.text).toBe(code);
  });

  it('is still unwrapped when the model added the fence', async () => {
    const result = await runTransform({
      transform: getTransform('fix-grammar')!,
      context: { selection: 'Text.', format: 'md' },
      generators: [ai('```markdown\nText!\n```')]
    });
    expect(result.text).toBe('Text!');
  });
});

describe('a section and its subsections', () => {
  const doc = '# T\n\n## A\n\nIntro.\n\n### A1\n\nBy hand.\n\n## B\n\nb\n';
  const section = (slug: string) => findBySlug(parseOutline(doc, 'md'), slug)!;

  it('keeps the subsections and does not send them', async () => {
    const gen = ai('New intro.');
    const result = await regenerateSection({ source: doc, section: section('a'), format: 'md', generators: [gen] });
    expect(result.document).toBe(doc.replace('Intro.', 'New intro.'));
    expect(gen.calls[0]?.prompt).not.toContain('By hand.');
    expect(gen.calls[0]?.prompt).toContain('"A1"');
  });

  it('rewrites them when asked to', async () => {
    const gen = ai('All new.');
    const result = await regenerateSection({
      source: doc,
      section: section('a'),
      scope: 'all',
      format: 'md',
      generators: [gen]
    });
    expect(result.document).toBe('# T\n\n## A\n\nAll new.\n\n## B\n\nb\n');
  });

  it('explains a section that has only subsections', async () => {
    const source = '# T\n\n## A\n\n### A1\n\ntext\n';
    await expect(
      regenerateSection({
        source,
        section: findBySlug(parseOutline(source, 'md'), 'a')!,
        format: 'md',
        generators: [ai('x')]
      })
    ).rejects.toThrow(/only subsections/);
  });
});
