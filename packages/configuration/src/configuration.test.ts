import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  configFromEnv,
  loadConfig,
  parseConfigFile,
  providerFromEnv,
  resolveApiKey,
  resolveConfig
} from './index';

describe('parseConfigFile', () => {
  it('reads a valid config', () => {
    const { config, issues } = parseConfigFile('{"defaultFormat":"html","model":"gpt-4o"}');
    expect(issues).toEqual([]);
    expect(config).toEqual({ defaultFormat: 'html', model: 'gpt-4o' });
  });

  it('reports invalid JSON without throwing', () => {
    const { config, issues } = parseConfigFile('{not json');
    expect(config).toEqual({});
    expect(issues[0]).toContain('not valid JSON');
  });

  it('rejects unknown keys so typos surface', () => {
    const { config, issues } = parseConfigFile('{"defaultFromat":"html"}');
    expect(config).toEqual({});
    expect(issues.join(' ')).toMatch(/unrecognized|defaultFromat/i);
  });

  it('rejects out-of-range values', () => {
    expect(parseConfigFile('{"defaultFormat":"pdf"}').issues).not.toEqual([]);
    expect(parseConfigFile('{"requestTimeoutMs":-1}').issues).not.toEqual([]);
  });

  it('accepts a pricing table', () => {
    const { config, issues } = parseConfigFile(
      '{"pricing":{"gpt-4o":{"inputPerMTok":2.5,"outputPerMTok":10}}}'
    );
    expect(issues).toEqual([]);
    expect(config.pricing).toEqual({ 'gpt-4o': { inputPerMTok: 2.5, outputPerMTok: 10 } });
  });

  it('treats an empty object as contributing nothing', () => {
    expect(parseConfigFile('{}')).toEqual({ config: {}, issues: [] });
  });
});

describe('environment resolution', () => {
  it('prefers the DocForge-specific key once a provider is named', () => {
    const env = { DOCFORGE_API_KEY: 'a', ANTHROPIC_API_KEY: 'b', DOCFORGE_PROVIDER: 'anthropic' };
    expect(resolveApiKey(env, 'anthropic')).toBe('a');
    expect(resolveApiKey({ OPENAI_API_KEY: 'c' }, 'openai')).toBe('c');
    expect(resolveApiKey({}, 'openai')).toBeUndefined();
  });

  it('infers the provider from whichever key is set', () => {
    expect(providerFromEnv({ ANTHROPIC_API_KEY: 'x' })).toBe('anthropic');
    expect(providerFromEnv({ OPENAI_API_KEY: 'x' })).toBe('openai');
    expect(providerFromEnv({ DOCFORGE_PROVIDER: 'openai', ANTHROPIC_API_KEY: 'x' })).toBe('openai');
    expect(providerFromEnv({})).toBeUndefined();
  });

  it('enables AI when a key is present', () => {
    expect(configFromEnv({ ANTHROPIC_API_KEY: 'x' }).aiEnabled).toBe(true);
    expect(configFromEnv({}).aiEnabled).toBeUndefined();
  });

  it('reads a timeout override, ignoring nonsense', () => {
    expect(configFromEnv({ DOCFORGE_TIMEOUT_MS: '5000' }).requestTimeoutMs).toBe(5000);
    expect(configFromEnv({ DOCFORGE_TIMEOUT_MS: 'soon' }).requestTimeoutMs).toBeUndefined();
    expect(configFromEnv({ DOCFORGE_TIMEOUT_MS: '-1' }).requestTimeoutMs).toBeUndefined();
  });
});

describe('resolveConfig precedence', () => {
  it('defaults when nothing is supplied', () => {
    expect(resolveConfig().config).toEqual(DEFAULT_CONFIG);
  });

  it('layers the config file over the defaults', () => {
    const { config, usedFile } = resolveConfig({ fileContents: '{"defaultFormat":"html"}' });
    expect(config.defaultFormat).toBe('html');
    expect(config.defaultTone).toBe(DEFAULT_CONFIG.defaultTone);
    expect(usedFile).toBe(true);
  });

  it('lets the environment beat the config file', () => {
    const { config } = resolveConfig({
      fileContents: '{"model":"from-file"}',
      env: { DOCFORGE_MODEL: 'from-env' }
    });
    expect(config.model).toBe('from-env');
  });

  it('lets explicit overrides beat everything', () => {
    const { config } = resolveConfig({
      fileContents: '{"model":"from-file"}',
      env: { DOCFORGE_MODEL: 'from-env' },
      overrides: { model: 'from-flag' }
    });
    expect(config.model).toBe('from-flag');
  });

  it('degrades to defaults when the file is broken, and reports why', () => {
    const { config, issues, usedFile } = resolveConfig({ fileContents: 'nonsense' });
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(issues).toHaveLength(1);
    expect(usedFile).toBe(false);
  });

  it('does not treat an absent file as an empty file', () => {
    expect(resolveConfig({ fileContents: undefined }).usedFile).toBe(false);
    expect(resolveConfig({ fileContents: '{}' }).usedFile).toBe(false);
  });

  it('keeps loadConfig working without a file', () => {
    expect(loadConfig({ DOCFORGE_FORMAT: 'html' }).defaultFormat).toBe('html');
  });
});

describe('provider, key and model belong together', () => {
  const both = { ANTHROPIC_API_KEY: 'key-a', OPENAI_API_KEY: 'key-o' };

  it('returns the key of the provider it is asked about', () => {
    expect(resolveApiKey(both, 'openai')).toBe('key-o');
    expect(resolveApiKey(both, 'anthropic')).toBe('key-a');
    expect(resolveApiKey({ ANTHROPIC_API_KEY: 'key-a' }, 'openai')).toBeUndefined();
    expect(
      resolveApiKey({ ...both, DOCFORGE_API_KEY: 'own', DOCFORGE_PROVIDER: 'openai' }, 'openai')
    ).toBe('own');
  });

  it('uses the provider the config file names when it has a key for it', () => {
    const { config } = resolveConfig({ env: both, fileContents: '{"provider":"openai"}' });
    expect(config.provider).toBe('openai');
    expect(config.model).toMatch(/^gpt-/);
  });

  it('uses the key that exists when the file names a provider without one', () => {
    // `docforge init` writes the default provider; a user who only has the other
    // key must not lose AI because of it.
    const { config } = resolveConfig({
      env: { OPENAI_API_KEY: 'key-o' },
      fileContents: '{"provider":"anthropic"}'
    });
    expect(config.provider).toBe('openai');
  });

  it('lets DOCFORGE_PROVIDER beat everything', () => {
    const { config } = resolveConfig({
      env: { ...both, DOCFORGE_PROVIDER: 'anthropic' },
      fileContents: '{"provider":"openai"}'
    });
    expect(config.provider).toBe('anthropic');
  });

  it('does not keep the model of another provider from an old config file', () => {
    const { config, aiIssues, configuredModel } = resolveConfig({
      env: { OPENAI_API_KEY: 'key-o' },
      fileContents: '{"provider":"anthropic","model":"claude-3-5-sonnet-latest"}'
    });
    expect(config.model).toMatch(/^gpt-/);
    expect(configuredModel).toBeUndefined();
    expect(aiIssues.join(' ')).toContain('belongs to Anthropic');
  });

  it('tells a chosen model from a default', () => {
    expect(resolveConfig().configuredModel).toBeUndefined();
    expect(resolveConfig({ fileContents: '{"model":""}' }).configuredModel).toBeUndefined();
    expect(resolveConfig({ overrides: { model: 'claude-x' } }).configuredModel).toBe('claude-x');
  });
});

/** Fixtures are put together at runtime, so that no scanner takes them for real. */
const key = {
  anthropic: ['sk', 'ant', 'api03', 'TESTONLY0000000000'].join('-'),
  openai: ['sk', 'proj', 'TESTONLY0000000000'].join('-'),
  legacy: ['sk', 'TESTONLYlegacy0000000000'].join('-')
};

describe('a key goes to the provider it belongs to, or nowhere', () => {
  it('reads the owner of DOCFORGE_API_KEY from the key', () => {
    for (const provider of ['anthropic', 'openai'] as const) {
      const { config, aiIssues } = resolveConfig({ env: { DOCFORGE_API_KEY: key[provider] } });
      expect(config.provider).toBe(provider);
      expect(config.aiEnabled).toBe(true);
      expect(aiIssues).toEqual([]);
    }
  });

  it('does not guess when the key does not say whose it is', () => {
    const env = { DOCFORGE_API_KEY: key.legacy };
    expect(resolveApiKey(env, 'anthropic')).toBeUndefined();
    expect(resolveApiKey(env, 'openai')).toBeUndefined();
    const { config, aiIssues } = resolveConfig({ env, fileContents: '{"provider":"openai"}' });
    expect(config.aiEnabled).toBe(false);
    expect(aiIssues.join(' ')).toContain('DOCFORGE_API_KEY is not used');
    expect(aiIssues.join(' ')).not.toContain(key.legacy);
  });

  it('uses such a key when the user names the provider', () => {
    const env = { DOCFORGE_API_KEY: key.legacy, DOCFORGE_PROVIDER: 'openai' };
    expect(resolveApiKey(env, 'openai')).toBe(key.legacy);
    expect(resolveApiKey(env, 'anthropic')).toBeUndefined();
  });

  it('refuses keys that are in the wrong variable, without repeating them', () => {
    for (const env of [
      { ANTHROPIC_API_KEY: key.openai },
      { ANTHROPIC_API_KEY: key.legacy },
      { OPENAI_API_KEY: key.anthropic, DOCFORGE_PROVIDER: 'openai' },
      { DOCFORGE_API_KEY: key.anthropic, DOCFORGE_PROVIDER: 'openai' }
    ]) {
      const { config, aiIssues } = resolveConfig({ env });
      expect(resolveApiKey(env, config.provider), JSON.stringify(Object.keys(env))).toBeUndefined();
      expect(config.aiEnabled).toBe(false);
      for (const secret of Object.values(key)) expect(aiIssues.join(' ')).not.toContain(secret);
    }
  });

  it('falls back to the vendor variable when the DocForge key does not fit', () => {
    const env = {
      DOCFORGE_API_KEY: key.anthropic,
      OPENAI_API_KEY: key.openai,
      DOCFORGE_PROVIDER: 'openai'
    };
    expect(resolveApiKey(env, 'openai')).toBe(key.openai);
  });

  it('says that a provider is misspelled', () => {
    const { aiIssues } = resolveConfig({ env: { DOCFORGE_PROVIDER: 'antropic' } });
    expect(aiIssues.join(' ')).toContain('DOCFORGE_PROVIDER must be');
  });
});

describe('who may switch AI on', () => {
  const env = { ANTHROPIC_API_KEY: key.anthropic };

  it('a project that says no is taken at its word', () => {
    const { config, aiIssues } = resolveConfig({ env, fileContents: '{"aiEnabled":false}' });
    expect(config.aiEnabled).toBe(false);
    expect(aiIssues.join(' ')).toContain('DOCFORGE_AI=on');
  });

  it('the person at the machine has the last word', () => {
    const off = '{"aiEnabled":false}';
    const on = '{"aiEnabled":true}';
    expect(resolveConfig({ env: { ...env, DOCFORGE_AI: 'on' }, fileContents: off }).config.aiEnabled).toBe(true);
    expect(resolveConfig({ env: { ...env, DOCFORGE_AI: 'off' }, fileContents: on }).config.aiEnabled).toBe(false);
    expect(resolveConfig({ env: { ...env, DOCFORGE_AI: 'off' } }).config.aiEnabled).toBe(false);
  });
});

describe('credentials in docforge.config.json', () => {
  it.each([
    ['an unknown field', `{"apiKey":"${key.legacy}"}`],
    ['the model', `{"model":"${key.anthropic}"}`],
    ['a nested field', `{"pricing":{"x":{"token":"abc"}}}`]
  ])('are reported and never repeated: %s', (_where, contents) => {
    const { issues } = parseConfigFile(contents);
    expect(issues[0]).toContain('seems to contain an API key');
    for (const secret of Object.values(key)) expect(issues.join(' ')).not.toContain(secret);
  });

  it('do not appear in the message about broken JSON', () => {
    const { issues } = parseConfigFile(`{"apiKey": "${key.legacy}" oops`);
    expect(issues.join(' ')).toContain('not valid JSON');
    expect(issues.join(' ')).not.toContain('LEGACY');
    expect(issues.join(' ')).not.toContain(key.legacy);
  });

  it('are not shown as a model', () => {
    const { config, aiIssues } = resolveConfig({ env: { DOCFORGE_MODEL: key.legacy } });
    expect(config.model).toMatch(/^claude-/);
    expect(aiIssues.join(' ')).toContain('looks like an API key');
    expect(aiIssues.join(' ')).not.toContain(key.legacy);
  });

  it('an ordinary file is not suspicious', () => {
    expect(parseConfigFile('{"provider":"openai","model":"gpt-6-luna","aiEnabled":true}').issues).toEqual([]);
  });
});
