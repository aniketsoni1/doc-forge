import type { DocSpec } from '@dfg/core';
import type { Template, TemplateSummary } from './types';
import { analyzePrompt, type PromptAnalysis } from './heuristics';
import { PRESETS } from './presets';

const BY_ID = new Map<string, Template>(PRESETS.map((t) => [t.id, t]));

/** Words that name a kind of document, by template id. */
const KINDS: Record<string, string[]> = {
  readme: ['readme', 'read me'],
  blog: ['blog post', 'blog', 'article'],
  report: ['report', 'analysis', 'memo', 'whitepaper', 'white paper', 'study'],
  landing: ['landing page', 'product page', 'homepage', 'sales page'],
  changelog: ['changelog', 'change log', 'release note'],
  letter: ['cover letter', 'letter', 'email'],
  runbook: ['runbook', 'playbook', 'incident guide', 'recovery procedure'],
  api: ['api reference', 'api documentation', 'api doc', 'rest api']
};

export function listTemplates(): TemplateSummary[] {
  return PRESETS.map((t) => ({ id: t.id, title: t.title, description: t.description }));
}

export function getTemplate(id: string): Template | undefined {
  const direct = BY_ID.get(id);
  if (direct) return direct;
  return PRESETS.find((t) => t.aliases.includes(id));
}

/**
 * Choose the template: an explicit id if there is one, otherwise the kind of
 * document that the request names first. "Report about our email service" is a
 * report and not an email, because people say first what they want.
 */
export function resolveTemplate(spec: DocSpec): Template {
  const explicit = spec.template ? getTemplate(spec.template) : undefined;
  if (explicit) return explicit;

  const prompt = spec.prompt.toLowerCase();
  let best: { id: string; at: number } | undefined;
  for (const [id, words] of Object.entries(KINDS)) {
    for (const word of words) {
      const at = new RegExp(`\\b${word}s?\\b`).exec(prompt)?.index;
      if (at !== undefined && (!best || at < best.at)) best = { id, at };
    }
  }
  return getTemplate(best?.id ?? 'document')!;
}

export interface ComposeResult {
  markdown: string;
  template: Template;
  analysis: PromptAnalysis;
}

/** Deterministically compose a Markdown document body from a spec. */
export function composeMarkdown(spec: DocSpec): ComposeResult {
  const analysis = analyzePrompt(spec.prompt, spec.title);
  const template = resolveTemplate(spec);
  const markdown = template.build({ spec, analysis });
  return { markdown, template, analysis };
}

/** Extract ATX H2 headings from a Markdown document, in order. */
export function extractSections(markdown: string): string[] {
  const out: string[] = [];
  for (const line of markdown.split('\n')) {
    const m = /^##\s+(.*)$/.exec(line);
    if (m?.[1]) out.push(m[1].trim());
  }
  return out;
}
