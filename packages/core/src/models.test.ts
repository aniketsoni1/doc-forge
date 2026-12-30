import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODELS,
  chooseModel,
  classifyHttpFailure,
  findCredentials,
  providerOfKey,
  providerOfModel
} from './index';

/** Fixtures are put together at runtime; see redact.test.ts for the reason. */
const glue = (...parts: string[]): string => parts.join('');

describe('chooseModel', () => {
  it('picks a model of the right provider when none is configured', () => {
    for (const provider of ['anthropic', 'openai'] as const) {
      const choice = chooseModel(provider);
      expect(choice).toEqual({ model: DEFAULT_MODELS[provider], automatic: true });
      expect(providerOfModel(choice.model)).toBe(provider);
    }
  });

  it('treats an empty setting as automatic', () => {
    expect(chooseModel('anthropic', '  ').automatic).toBe(true);
  });

  it('keeps a configured model, known or not', () => {
    expect(chooseModel('anthropic', 'claude-x')).toEqual({ model: 'claude-x', automatic: false });
    expect(chooseModel('openai', 'my-fine-tune').model).toBe('my-fine-tune');
  });

  it('does not use a model of the other provider, and says so', () => {
    const choice = chooseModel('openai', 'claude-3-5-sonnet-latest');
    expect(choice.model).toBe(DEFAULT_MODELS.openai);
    expect(choice.warning).toContain('belongs to Anthropic');
  });
});

describe('providerOfKey', () => {
  it('recognises only prefixes that one vendor uses', () => {
    expect(providerOfKey(glue('sk-ant-', 'x'))).toBe('anthropic');
    expect(providerOfKey(glue('sk-proj-', 'x'))).toBe('openai');
    expect(providerOfKey('sk-test')).toBeUndefined();
    expect(providerOfKey('anything')).toBeUndefined();
  });
});

describe('classifyHttpFailure', () => {
  const anthropic = (type: string, message = '', code?: string) =>
    JSON.stringify({
      type: 'error',
      error: { type, message, ...(code ? { details: { error_code: code } } : {}) }
    });
  const openai = (code: string, type = 'invalid_request_error', message = '') =>
    JSON.stringify({ error: { message, type, code } });

  it.each([
    [429, anthropic('rate_limit_error'), 'rate_limit'],
    [429, anthropic('rate_limit_error', '', 'enforced_spend_limit_reached'), 'billing'],
    [402, anthropic('billing_error'), 'billing'],
    [400, anthropic('invalid_request_error', 'Your credit balance is too low to access the API.'), 'billing'],
    [400, anthropic('invalid_request_error', 'prompt is too long: 1200000 tokens'), 'context_too_large'],
    [404, anthropic('not_found_error', 'model: claude-3-5-sonnet-latest'), 'unsupported_model'],
    [529, anthropic('overloaded_error'), 'unavailable'],
    [429, openai('rate_limit_exceeded', 'requests'), 'rate_limit'],
    [429, openai('insufficient_quota', 'insufficient_quota'), 'billing'],
    [429, openai('credit_balance_exhausted', 'insufficient_quota'), 'billing'],
    [404, openai('model_not_found'), 'unsupported_model'],
    [400, openai('context_length_exceeded'), 'context_too_large'],
    [400, openai('unsupported_parameter'), 'invalid_response'],
    [401, openai('invalid_api_key'), 'auth'],
    [502, '<html>Bad gateway</html>', 'unavailable'],
    [500, '', 'unavailable']
  ])('reads %i %s as %s', (status, body, code) => {
    expect(classifyHttpFailure(status, body).code).toBe(code);
  });

  it('shows the sentence of the provider and not the JSON around it', () => {
    const failure = classifyHttpFailure(404, anthropic('not_found_error', 'model: gone'));
    expect(failure.detail).toBe('model: gone');
  });

  it('does not advise a retry when the request itself is wrong', () => {
    const failure = classifyHttpFailure(400, openai('unsupported_parameter'));
    expect(failure.recovery).toMatch(/retrying will not help/i);
  });
});

describe('findCredentials', () => {
  it.each([
    [glue('sk-ant-', 'api03-AAAA0000AAAA0000AAAA'), 'API key'],
    [glue('sk-', 'proj-abcd0000abcd0000abcd'), 'API key'],
    [glue('AIza', 'A0'.repeat(16)), 'API key'],
    [glue('gh', 'p_', 'a1'.repeat(18)), 'access token'],
    [glue('dapi', '0a'.repeat(16)), 'access token'],
    [glue('AKIA', 'A1'.repeat(8)), 'cloud access key'],
    [glue('-----BEGIN RSA ', 'PRIVATE KEY-----'), 'private key'],
    ['postgres://app:pa55word@db.internal/main', 'password in a connection string'],
    [glue('pass', 'word: "Tr0ub4dor3"'), 'password or secret value'],
    [glue('client_sec', 'ret = abc123def456'), 'password or secret value']
  ])('finds a credential in %s', (text, kind) => {
    expect(findCredentials(`before ${text} after`)).toContain(kind);
  });

  it.each([
    'password: required, at least 12 characters',
    'The token: short-lived and rotated daily',
    'api_key = os.environ["API_KEY_2"]',
    'password=${DB_PASSWORD_1}',
    'api_key: <your-key-1>',
    'token: xxxxxxxx1',
    'https://example.com:8080/docs',
    'pip install sk-learn-contrib-something-long',
    'A README about secrets management and key rotation.'
  ])('stays quiet about %s', (text) => {
    expect(findCredentials(text)).toEqual([]);
  });

  it('returns kinds and never values', () => {
    const secret = glue('sk-ant-', 'api03-AAAA0000AAAA0000AAAA');
    expect(JSON.stringify(findCredentials(secret))).not.toContain('AAAA');
  });
});
