import type { DocSpec } from './types';

/**
 * The words that ask an AI for a document. One place for every provider, so that
 * the same request gives the same kind of document whoever answers it.
 */
export function documentPrompt(spec: DocSpec): string {
  // A rewrite prompt is already complete. Adding "produce a Markdown document,
  // tone neutral, length medium" would contradict "correct only the grammar".
  if (spec.intent === 'rewrite') return spec.prompt;

  const target = spec.format === 'html' ? 'a complete, valid HTML5 document' : 'a Markdown document';
  return [
    `Produce ${target} for the following request.`,
    `Tone: ${spec.tone}. Length: ${spec.length}.`,
    spec.template ? `Follow the conventions of a "${spec.template}".` : '',
    'Use only facts from the request. Do not invent names, numbers, dates, commands, links, licences or features. Where the document needs something the request does not say, write "TODO:" and what is missing.',
    'Output ONLY the document. No preamble, no explanation, no surrounding code fences.',
    '',
    `Request: ${spec.prompt}`
  ]
    .filter(Boolean)
    .join('\n');
}

const WRAPPING_FENCE = /^(`{3,}|~{3,})[^\n`]*\n([\s\S]*?)\n\1$/;

/** True when a text is a single fenced code block and nothing else. */
export function isFenced(text: string): boolean {
  return WRAPPING_FENCE.test(text.trim());
}

/** Strip a single code fence that a model put around its whole answer. */
export function stripWrappingFence(text: string): string {
  const trimmed = text.trim();
  return WRAPPING_FENCE.exec(trimmed)?.[2] ?? trimmed;
}
