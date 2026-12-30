import { describe, expect, it } from 'vitest';
import { amount, mapOf, recordOf, wholeNumberFrom } from './fields';
import { parseDocSpec, safeParseDocSpec } from './schema';
import { BUILTIN_TOOLS, WRITE_FILE_TOOL } from './permissions';
import { DocValidationError, GeneratorUnavailableError } from './errors';

describe('parseDocSpec', () => {
  it('applies defaults for a bare prompt', () => {
    const spec = parseDocSpec({ prompt: 'Write a README for my CLI' });
    expect(spec).toMatchObject({
      prompt: 'Write a README for my CLI',
      format: 'md',
      tone: 'neutral',
      length: 'medium',
      variables: {}
    });
    expect(spec.template).toBeUndefined();
  });

  it('trims the prompt and keeps explicit fields', () => {
    const spec = parseDocSpec({
      prompt: '  Landing page for Acme  ',
      format: 'html',
      tone: 'marketing',
      length: 'long',
      template: 'landing',
      title: 'Acme',
      variables: { product: 'Acme' }
    });
    expect(spec.prompt).toBe('Landing page for Acme');
    expect(spec.format).toBe('html');
    expect(spec.tone).toBe('marketing');
    expect(spec.template).toBe('landing');
    expect(spec.variables.product).toBe('Acme');
  });

  it('rejects an empty prompt', () => {
    const res = safeParseDocSpec({ prompt: '   ' });
    expect(res.success).toBe(false);
  });

  it('rejects an unknown format', () => {
    const res = safeParseDocSpec({ prompt: 'x', format: 'pdf' });
    expect(res.success).toBe(false);
  });

  it('rejects unknown keys (strict)', () => {
    const res = safeParseDocSpec({ prompt: 'x', bogus: true });
    expect(res.success).toBe(false);
  });
});

describe('permission model', () => {
  it('flags file writes as requiring approval', () => {
    expect(WRITE_FILE_TOOL.requiresApproval).toBe(true);
    expect(WRITE_FILE_TOOL.network).toBe(false);
  });

  it('exposes the built-in tool descriptors', () => {
    expect(BUILTIN_TOOLS.some((t) => t.action === 'network')).toBe(true);
  });
});

describe('errors', () => {
  it('carries a stable code', () => {
    expect(new GeneratorUnavailableError('byok', 'no key').code).toBe('generator_unavailable');
    expect(new DocValidationError(['bad tag']).issues).toEqual(['bad tag']);
  });
});

describe('checking outside input', () => {
  it('fills in the defaults and trims', () => {
    expect(parseDocSpec({ prompt: ' x ', title: ' T ' })).toEqual({
      prompt: 'x',
      title: 'T',
      format: 'md',
      tone: 'neutral',
      length: 'medium',
      variables: {}
    });
  });

  it.each([
    [undefined, ' must be an object'],
    [[], ' must be an object'],
    [{}, 'prompt is missing'],
    [{ prompt: '' }, 'prompt must not be empty'],
    [{ prompt: 'x', tone: 'loud' }, 'tone must be one of "neutral"'],
    [{ prompt: 'x', lenght: 'short' }, 'lenght is not a known field'],
    [{ prompt: 'x', variables: { a: 1 } }, 'variables "a" must be a text'],
    [{ prompt: 'x', constructor: 'y' }, 'constructor is not a known field'],
    [JSON.parse('{"prompt":"x","__proto__":{"format":"html"}}'), '__proto__ is not a known field']
  ])('says what is wrong with %j', (input, message) => {
    const result = safeParseDocSpec(input);
    expect(result.success).toBe(false);
    const issues = result.success ? [] : result.issues;
    expect(issues.map((issue) => `${issue.path} ${issue.message}`).join('; ')).toContain(message);
    expect(() => parseDocSpec(input)).toThrow(/Invalid request/);
  });

  it('checks numbers and nested objects', () => {
    const price = mapOf(recordOf({ in: amount }));
    expect(price({ a: { in: 0 } })).toBeUndefined();
    expect(price({ a: { in: -1 } })).toBe('"a" "in" must be a number of at least 0');
    expect(price({ a: {} })).toBe('"a" "in" is missing');
    expect(price({ a: { in: Number.NaN } })).toBeDefined();
    expect(wholeNumberFrom(1)(1.5)).toBeDefined();
    expect(wholeNumberFrom(1)('5')).toBeDefined();
  });
});
