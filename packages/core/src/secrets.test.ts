import { describe, expect, it } from 'vitest';
import { CANARY, HARMLESS, MULTI_LINE, SINGLE_LINE } from './secret-shapes';
import { findCredentials, redactSecrets } from './redact';
import { maskSecrets } from './secrets';

const SHAPES = [...SINGLE_LINE, ...MULTI_LINE].map((each) => [each.name, each] as const);

describe('credentials in the shapes that texts have', () => {
  it.each(SHAPES)('are taken out of messages: %s', (_name, { text, keeps }) => {
    const safe = redactSecrets(text);
    expect(safe).not.toContain(CANARY);
    for (const part of keeps ?? []) expect(safe).toContain(part);
    expect(redactSecrets(safe)).toBe(safe);
  });

  // The question before sending is quiet about words without a digit and about very
  // short ones: a document says "password: required" more often than a password.
  it.each(SHAPES.filter(([, { text }]) => /(?=\w{8})CANARY\w*\d/.test(text)))(
    'are noticed before a text is sent: %s',
    (_name, { text }) => {
      expect(findCredentials(`Some text.\n\n${text}\n`).length).toBeGreaterThan(0);
    }
  );

  it.each(HARMLESS)('are not seen where there are none: %s', (text) => {
    expect(redactSecrets(text)).toBe(text);
    expect(findCredentials(text)).toEqual([]);
  });

  it('are returned with their value, so that nobody has to search again', () => {
    expect(maskSecrets('a=1 password=CANARY1 b=2').found).toEqual([
      { kind: 'password or secret value', value: 'CANARY1' }
    ]);
  });
});

describe('examples in documentation', () => {
  it.each([
    'postgres://user:password@localhost:5432/app',
    'postgres://user:${DB_PASSWORD}@localhost/app',
    'export ANTHROPIC_API_KEY=your-key-1',
    'token: "<token-1>"',
    '`password: example123`'
  ])('need no question: %s', (text) => {
    expect(findCredentials(text)).toEqual([]);
  });
});

describe('time', () => {
  const long = (part: string): string => part.repeat(Math.ceil(300_000 / part.length));
  it.each([
    'a.', 'a-', ' ', 'password ', 'password=', 'password="', 'password={', 'eyJ-', 'sk-', '://', 'a://b@',
    '<password ', '"name":"password",', 'curl -u ', 'az login ', 'token is ', '\\', '"', 'https://a.a.'
  ])('stays short for many repetitions of %j', (part) => {
    const start = performance.now();
    findCredentials(`password:${long(part)}`);
    findCredentials(long(part));
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});
