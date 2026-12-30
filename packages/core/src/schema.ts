import { DocForgeError } from './errors';
import { checkFields, filledText, mapOf, oneOf, text, type FieldIssue } from './fields';
import type { DocFormat, DocLength, DocSpec, DocTone } from './types';

export const DOC_FORMATS: readonly DocFormat[] = ['md', 'html'];
export const DOC_TONES: readonly DocTone[] = [
  'neutral',
  'formal',
  'friendly',
  'technical',
  'marketing'
];
export const DOC_LENGTHS: readonly DocLength[] = ['short', 'medium', 'long'];

/** A request as a host gives it; what is missing gets a default. */
export interface DocSpecInput {
  prompt: string;
  format?: DocFormat;
  tone?: DocTone;
  length?: DocLength;
  template?: string;
  title?: string;
  variables?: Record<string, string>;
}

const FIELDS = {
  prompt: filledText,
  format: oneOf(...DOC_FORMATS),
  tone: oneOf(...DOC_TONES),
  length: oneOf(...DOC_LENGTHS),
  template: filledText,
  title: filledText,
  variables: mapOf(text)
};

export type DocSpecResult =
  | { success: true; data: DocSpec }
  | { success: false; issues: FieldIssue[] };

/** Check a request and fill in the defaults, without throwing. */
export function safeParseDocSpec(input: unknown): DocSpecResult {
  const issues = checkFields(input, FIELDS, ['prompt']);
  if (issues.length > 0) return { success: false, issues };
  const given = input as DocSpecInput;
  return {
    success: true,
    data: {
      prompt: given.prompt.trim(),
      format: given.format ?? 'md',
      tone: given.tone ?? 'neutral',
      length: given.length ?? 'medium',
      ...(given.template === undefined ? {} : { template: given.template.trim() }),
      ...(given.title === undefined ? {} : { title: given.title.trim() }),
      variables: { ...given.variables }
    }
  };
}

/** Check a request and fill in the defaults. Throws when something is wrong. */
export function parseDocSpec(input: unknown): DocSpec {
  const result = safeParseDocSpec(input);
  if (result.success) return result.data;
  throw new DocForgeError(
    'invalid_request',
    `Invalid request: ${result.issues.map((issue) => `${issue.path || 'input'} ${issue.message}`).join('; ')}.`
  );
}
