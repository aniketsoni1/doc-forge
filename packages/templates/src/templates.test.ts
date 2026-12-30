import { describe, expect, it } from 'vitest';
import { parseDocSpec } from '@dfg/core';
import { analyzePrompt } from './heuristics';
import { countTodos } from './prose';
import { composeMarkdown, resolveTemplate, listTemplates, getTemplate, extractSections } from './registry';

describe('analyzePrompt', () => {
  it('extracts a name from "called X"', () => {
    const a = analyzePrompt('Write a README for a CLI tool called Foobar');
    expect(a.name).toBe('Foobar');
  });

  it('extracts a feature list', () => {
    const a = analyzePrompt('Landing page with features: speed, safety, simplicity');
    expect(a.bullets).toEqual(['speed', 'safety', 'simplicity']);
  });

  it('derives a title when none is given', () => {
    const a = analyzePrompt('write a report about quarterly sales performance');
    expect(a.title.toLowerCase()).toContain('quarterly');
  });
});

describe('what a request says', () => {
  it.each([
    ['Write a blog post about data quality in lakehouse platforms', 'Data Quality in Lakehouse Platforms'],
    ['Runbook for restoring the orders database, including rollback steps', 'Runbook for Restoring the Orders Database'],
    ['Report about our email service: revenue, costs and risks', 'Our Email Service'],
    ['README for a CLI tool called Acme with features: fast, tiny', 'Acme'],
    ['Landing page for "Night Owl", a note app', '"Night Owl", a Note App'],
    ['Bericht über Qualität', 'Bericht Über Qualität']
  ])('gives the title of %s', (prompt, title) => {
    expect(analyzePrompt(prompt).title).toBe(title);
  });

  it.each([
    ['Notes with a, bb and cc', ['bb', 'cc']],
    ['Tool with features: log in, search and replace', ['log in', 'search', 'replace']],
    ['Tool with features: log in, and search and replace', ['log in', 'search and replace']],
    ['Report on sales: north, south', ['north', 'south']],
    ['A tool with one feature', []],
    ['README for my project', []]
  ])('finds the list in %s', (prompt, items) => {
    expect(analyzePrompt(prompt).bullets).toEqual(items);
  });

  it('knows what a name stands for', () => {
    expect(analyzePrompt('Write a README for a CLI tool called Acme')).toMatchObject({
      name: 'Acme',
      kind: 'a CLI tool'
    });
    expect(analyzePrompt('README for a tool').kind).toBeUndefined();
  });

  it('uses the sections that are asked for', () => {
    const spec = parseDocSpec({ prompt: 'Report on churn with sections: data, causes, plan', length: 'short' });
    expect(extractSections(composeMarkdown(spec).markdown)).toEqual(['Summary', 'Findings', 'Data', 'Causes', 'Plan']);
  });
});

describe('resolveTemplate', () => {
  it('honors an explicit template id', () => {
    expect(resolveTemplate(parseDocSpec({ prompt: 'anything', template: 'letter' })).id).toBe('letter');
  });

  it('resolves an alias', () => {
    expect(getTemplate('release-notes')?.id).toBe('changelog');
  });

  it('infers readme from the prompt', () => {
    expect(resolveTemplate(parseDocSpec({ prompt: 'Make a README for my project' })).id).toBe('readme');
  });

  it('infers changelog from the prompt', () => {
    expect(resolveTemplate(parseDocSpec({ prompt: 'Draft release notes for v2' })).id).toBe('changelog');
  });

  it('falls back to a general document', () => {
    expect(resolveTemplate(parseDocSpec({ prompt: 'zzz qqq' })).id).toBe('document');
  });

  it.each([
    ['Report about our email service', 'report'],
    ['Email to the team about the report', 'letter'],
    ['Runbook for the changelog job', 'runbook'],
    ['API documentation for the blog', 'api'],
    ['a post-mortem for the outage', 'document']
  ])('takes the kind that is named first: %s', (prompt, id) => {
    expect(resolveTemplate(parseDocSpec({ prompt })).id).toBe(id);
  });
});

describe('composeMarkdown', () => {
  it('is deterministic', () => {
    const spec = parseDocSpec({ prompt: 'Write a README for a tool called Acme' });
    expect(composeMarkdown(spec).markdown).toBe(composeMarkdown(spec).markdown);
  });

  it('produces exactly one H1', () => {
    for (const t of listTemplates()) {
      const spec = parseDocSpec({ prompt: 'Document about widgets', template: t.id });
      const md = composeMarkdown(spec).markdown;
      const h1 = md.split('\n').filter((l) => /^#\s/.test(l)).length;
      expect(h1, `template ${t.id}`).toBe(1);
    }
  });

  it('includes requested features as bullets', () => {
    const spec = parseDocSpec({ prompt: 'README for Acme with features: fast, tiny, typed', template: 'readme' });
    const md = composeMarkdown(spec).markdown;
    expect(md).toContain('- fast');
    expect(md).toContain('- typed');
    expect(extractSections(md)).toContain('Features');
  });

  it('scales section count with length', () => {
    const short = composeMarkdown(parseDocSpec({ prompt: 'blog about cats', template: 'blog', length: 'short' }));
    const long = composeMarkdown(parseDocSpec({ prompt: 'blog about cats', template: 'blog', length: 'long' }));
    expect(extractSections(long.markdown).length).toBeGreaterThan(extractSections(short.markdown).length);
  });
});

describe('an outline does not make things up', () => {
  const every = listTemplates().flatMap((template) =>
    (['short', 'medium', 'long'] as const).map((length) => ({ template: template.id, length }))
  );

  it.each(every)('$template, $length', ({ template, length }) => {
    const prompt = 'Document for a service called Zentrum with search, export';
    const { markdown } = composeMarkdown(parseDocSpec({ prompt, template, length }));

    // Older versions claimed all of this about any project.
    expect(markdown).not.toMatch(/npm install|Apache|\bMIT\b|dependency-light|works offline|save time|reduce cost/i);
    expect(markdown).not.toMatch(/with confidence|structured overview|everything you need|get started today/i);
    // Nor does it talk about DocForge or about the request.
    expect(markdown).not.toMatch(/docforge|prompt|placeholder|\bAI\b|generator/i);
    // What is missing is marked, and each heading has something below it.
    if (template !== 'changelog') expect(countTodos(markdown)).toBeGreaterThan(0);
    expect(markdown).not.toMatch(/^##+ .*\n\n(?=#{1,2} )/m);
    expect(markdown).not.toContain('undefined');
  });

  it('asks more questions in a longer document', () => {
    const open = (length: 'short' | 'medium' | 'long'): number =>
      countTodos(composeMarkdown(parseDocSpec({ prompt: 'Report on sales', length })).markdown);
    expect(open('short')).toBeLessThan(open('medium'));
    expect(open('medium')).toBeLessThan(open('long'));
  });

  it('sorts the entries of a changelog and leaves out what nobody said', () => {
    const { markdown } = composeMarkdown(
      parseDocSpec({ prompt: 'Release notes for Acme 2.0 with offline mode, faster search and fewer bugs' })
    );
    expect(markdown).toContain('## [2.0]');
    expect(markdown).toContain('Changes to Acme.');
    expect(markdown).toMatch(/### Added\n\n- offline mode\n\n### Changed\n\n- faster search\n\n### Fixed\n\n- fewer bugs/);
    expect(markdown).not.toContain('Semantic Versioning');
  });
});
