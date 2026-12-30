import { describe, expect, it } from 'vitest';
import { parseDocSpec } from '@dfg/core';
import { createTemplateGenerator } from '@dfg/generator-template';
import { findBySlug, parseOutline } from '@dfg/document-model';
import { MockGenerator } from '@dfg/testing';
import { getTransform } from '@dfg/transforms';
import { resolveAndGenerate } from './ladder';
import { runTransform } from './edit';
import { regenerateSection } from './section';

/** What a text is shown to, and what it is not. */

const failing = (id: string): MockGenerator =>
  new MockGenerator({ id, label: id, requiresNetwork: true, throwOnGenerate: true });
const working = (id: string): MockGenerator =>
  new MockGenerator({ id, label: id, requiresNetwork: true, content: '# Fine\n\nText.\n' });
const spec = parseDocSpec({ prompt: 'Report on tests' });

describe('one request shows a text to one AI', () => {
  it('a new document falls back to the templates and not to the next company', async () => {
    const first = failing('lm-api');
    const second = working('byok');
    const outcome = await resolveAndGenerate(spec, {
      generators: [first, second, createTemplateGenerator()]
    });
    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(0);
    expect(outcome.result.generatorUsed).toBe('template');
    expect(outcome.attempts.map((a) => a.status)).toEqual([
      'failed_error',
      'skipped_second_ai',
      'succeeded'
    ]);
    // The user should read about the failure, not about the rule.
    expect(outcome.fallbackSummary).not.toContain('byok');
  });

  it('an edit stops instead of trying the next company', async () => {
    const second = working('byok');
    await expect(
      runTransform({
        transform: getTransform('improve-clarity')!,
        context: { selection: 'private text', format: 'md' },
        generators: [failing('lm-api'), second]
      })
    ).rejects.toMatchObject({ code: 'no_generator' });
    expect(second.calls).toHaveLength(0);
  });

  it('an AI that is not available has not seen anything, so the next one is asked', async () => {
    const second = working('byok');
    const outcome = await resolveAndGenerate(spec, {
      generators: [
        new MockGenerator({ id: 'lm-api', available: false, requiresNetwork: true }),
        second,
        createTemplateGenerator()
      ]
    });
    expect(second.calls).toHaveLength(1);
    expect(outcome.capability.id).toBe('byok');
  });

  it('a picked AI is the only one, even when it is not available', async () => {
    const other = working('lm-api');
    const outcome = await resolveAndGenerate(spec, {
      generators: [
        other,
        new MockGenerator({ id: 'byok', available: false, requiresNetwork: true }),
        createTemplateGenerator()
      ],
      preferredId: 'byok'
    });
    expect(other.calls).toHaveLength(0);
    expect(outcome.result.generatorUsed).toBe('template');
  });
});

describe('the question before a text is sent', () => {
  const doc = '# Guide\n\n## Setup for db.internal\n\nOld text.\n\n### Details\n\nSECRET DETAILS\n';
  const setup = findBySlug(parseOutline(doc, 'md'), 'setup-for-dbinternal')!;

  it('shows exactly what the AI gets', async () => {
    const gen = working('byok');
    const seen: string[] = [];
    await regenerateSection({
      source: doc,
      section: setup,
      format: 'md',
      instruction: 'mention the port',
      generators: [gen],
      approveSending: (text) => Promise.resolve(seen.push(text) > 0)
    });
    expect(seen).toEqual([gen.calls[0]?.prompt]);
    // The heading and the instruction leave the machine too; the subsection does not.
    expect(seen[0]).toContain('db.internal');
    expect(seen[0]).toContain('mention the port');
    expect(seen[0]).not.toContain('SECRET DETAILS');
  });

  it('sends nothing when the answer is no', async () => {
    const gen = working('byok');
    const no = () => Promise.resolve(false);
    await expect(
      resolveAndGenerate(spec, { generators: [gen, createTemplateGenerator()], approveSending: no })
    ).rejects.toMatchObject({ code: 'not_sent' });
    await expect(
      runTransform({
        transform: getTransform('fix-grammar')!,
        context: { selection: 'text', format: 'md' },
        generators: [gen],
        approveSending: no
      })
    ).rejects.toMatchObject({ code: 'not_sent' });
    expect(gen.calls).toHaveLength(0);
  });

  it('is not asked when nothing leaves the machine', async () => {
    let asked = 0;
    const approveSending = () => Promise.resolve(++asked > 0);
    await resolveAndGenerate(spec, {
      generators: [working('byok'), createTemplateGenerator()],
      allowNetwork: false,
      approveSending
    });
    await runTransform({
      transform: getTransform('to-bullets')!,
      context: { selection: 'One. Two.', format: 'md' },
      generators: [working('byok')],
      approveSending
    });
    expect(asked).toBe(0);
  });
});
