import { z } from 'zod';
import {
  chooseModel,
  defaultModelFor,
  findCredentials,
  keyMismatch,
  looksLikeKey,
  providerOfKey,
  type DocFormat,
  type DocLength,
  type DocTone,
  type ModelProvider
} from '@dfg/core';

export type AiProvider = ModelProvider;

/** USD per million tokens, keyed by model-id prefix. */
export interface PriceOverride {
  inputPerMTok: number;
  outputPerMTok: number;
}

export interface DocForgeConfig {
  defaultFormat: DocFormat;
  defaultTone: DocTone;
  defaultLength: DocLength;
  /** Whether AI generation is permitted at all (network + BYO key). */
  aiEnabled: boolean;
  provider: AiProvider;
  model: string;
  /** Directory (relative to cwd) used for the prompt cache. */
  cacheDir: string;
  /** Abort a provider request after this many milliseconds. */
  requestTimeoutMs: number;
  /** User-supplied pricing, keyed by model-id prefix. */
  pricing: Record<string, PriceOverride>;
}

export const DEFAULT_CONFIG: DocForgeConfig = {
  defaultFormat: 'md',
  defaultTone: 'neutral',
  defaultLength: 'medium',
  aiEnabled: false,
  provider: 'anthropic',
  model: defaultModelFor('anthropic'),
  cacheDir: '.docforge-cache',
  requestTimeoutMs: 120_000,
  pricing: {}
};

/** The canonical config file name looked up in the working directory. */
export const CONFIG_FILE_NAME = 'docforge.config.json';

const priceSchema = z.object({
  inputPerMTok: z.number().nonnegative(),
  outputPerMTok: z.number().nonnegative()
});

/**
 * Schema for `docforge.config.json`. Every field is optional - the file layers
 * over the defaults - and unknown keys are rejected, so a typo surfaces as an
 * error instead of being silently ignored.
 */
export const configFileSchema = z
  .object({
    defaultFormat: z.enum(['md', 'html']).optional(),
    defaultTone: z.enum(['neutral', 'formal', 'friendly', 'technical', 'marketing']).optional(),
    defaultLength: z.enum(['short', 'medium', 'long']).optional(),
    aiEnabled: z.boolean().optional(),
    provider: z.enum(['anthropic', 'openai']).optional(),
    // Empty means "use a current model of the provider".
    model: z.string().optional(),
    cacheDir: z.string().min(1).optional(),
    requestTimeoutMs: z.number().int().positive().optional(),
    pricing: z.record(z.string(), priceSchema).optional()
  })
  .strict();

export type ConfigFile = z.infer<typeof configFileSchema>;

export interface ConfigFileResult {
  config: Partial<DocForgeConfig>;
  /** Human-readable problems found in the file; empty when it parsed cleanly. */
  issues: string[];
}

/** Where a JSON error is. The rest of the message quotes the file, which may hold a key. */
function jsonErrorPlace(err: unknown): string {
  const place = /line \d+ column \d+/.exec(err instanceof Error ? err.message : '');
  return place ? ` (${place[0]})` : '';
}

/**
 * True when a config file holds a credential. DocForge never reads keys from this
 * file, and people check it in, so finding one there is worth a warning.
 */
function holdsCredential(value: unknown, name = ''): boolean {
  if (typeof value === 'string') {
    if (looksLikeKey(value) || findCredentials(value).length > 0) return true;
    return /api[_-]?key|token|secret|password/i.test(name) && value.trim() !== '';
  }
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(([key, entry]) => holdsCredential(entry, key));
}

/**
 * Parse the contents of a `docforge.config.json`. Never throws: a malformed file
 * degrades to "no file settings" plus reportable issues, because a broken config
 * must not stop DocForge from producing a document.
 */
export function parseConfigFile(contents: string): ConfigFileResult {
  let raw: unknown;
  try {
    raw = JSON.parse(contents);
  } catch (err) {
    return { config: {}, issues: [`${CONFIG_FILE_NAME} is not valid JSON${jsonErrorPlace(err)}.`] };
  }

  const issues = holdsCredential(raw)
    ? [
        `${CONFIG_FILE_NAME} seems to contain an API key or a password. DocForge never reads keys from this file. Remove it, and replace the key if the file was shared or committed.`
      ]
    : [];

  const parsed = configFileSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      config: {},
      issues: [
        ...issues,
        ...parsed.error.issues.map(
          (i) => `${CONFIG_FILE_NAME}: ${i.path.join('.') || 'root'} - ${i.message}`
        )
      ]
    };
  }
  // Drop explicit undefined keys so object spread cannot clobber defaults.
  const config = Object.fromEntries(
    Object.entries(parsed.data).filter(([, v]) => v !== undefined)
  ) as Partial<DocForgeConfig>;
  return { config, issues };
}

export type EnvLike = Record<string, string | undefined>;

const VENDOR_VARIABLE: Readonly<Record<AiProvider, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY'
};

/** The provider the user named, as opposed to one inferred from a key. */
function namedProvider(env: EnvLike): AiProvider | undefined {
  const name = env.DOCFORGE_PROVIDER?.trim().toLowerCase();
  return name === 'anthropic' || name === 'openai' ? name : undefined;
}

/**
 * The API key for one provider, from the environment.
 *
 * `DOCFORGE_API_KEY` can hold a key of either company. It is used only when the
 * key says whose it is, or when `DOCFORGE_PROVIDER` does. A project's config file
 * does not count: it cannot know what is in this machine's environment.
 */
export function resolveApiKey(env: EnvLike, provider: AiProvider): string | undefined {
  const own = env.DOCFORGE_API_KEY?.trim();
  if (own && !keyMismatch(provider, own)) {
    if (providerOfKey(own) === provider || namedProvider(env) === provider) return own;
  }
  const vendor = env[VENDOR_VARIABLE[provider]]?.trim();
  return vendor && !keyMismatch(provider, vendor) ? vendor : undefined;
}

/** Why a key in the environment is not used. The texts never contain a key. */
export function apiKeyIssues(env: EnvLike, provider: AiProvider): string[] {
  const issues: string[] = [];
  const named = env.DOCFORGE_PROVIDER?.trim();
  if (named && !namedProvider(env)) {
    issues.push('DOCFORGE_PROVIDER must be "anthropic" or "openai".');
  }

  const own = env.DOCFORGE_API_KEY?.trim();
  if (own && resolveApiKey(env, provider) !== own) {
    issues.push(
      `DOCFORGE_API_KEY is not used. ${
        keyMismatch(provider, own) ??
        'It does not say which provider it is for: set DOCFORGE_PROVIDER to anthropic or openai.'
      }`
    );
  }

  const vendor = env[VENDOR_VARIABLE[provider]]?.trim();
  const mismatch = vendor ? keyMismatch(provider, vendor) : undefined;
  if (mismatch) issues.push(`${VENDOR_VARIABLE[provider]} is not used. ${mismatch}`);
  return issues;
}

/** Infer a provider from whichever key is present. */
export function providerFromEnv(env: EnvLike = {}): AiProvider | undefined {
  const own = env.DOCFORGE_API_KEY ? providerOfKey(env.DOCFORGE_API_KEY) : undefined;
  return (
    namedProvider(env) ??
    own ??
    (resolveApiKey(env, 'anthropic')
      ? 'anthropic'
      : resolveApiKey(env, 'openai')
        ? 'openai'
        : undefined)
  );
}

/** `DOCFORGE_AI=off` rules AI out, `on` allows it even where a project says no. */
function aiSwitch(env: EnvLike): boolean | undefined {
  const value = env.DOCFORGE_AI?.trim().toLowerCase();
  if (value === 'on' || value === 'true' || value === '1') return true;
  if (value === 'off' || value === 'false' || value === '0') return false;
  return undefined;
}

/** Extract config settings from environment variables. */
export function configFromEnv(env: EnvLike = {}): Partial<DocForgeConfig> {
  const fromEnv: Partial<DocForgeConfig> = {};
  if (env.DOCFORGE_FORMAT === 'md' || env.DOCFORGE_FORMAT === 'html') {
    fromEnv.defaultFormat = env.DOCFORGE_FORMAT;
  }
  if (env.DOCFORGE_MODEL) fromEnv.model = env.DOCFORGE_MODEL;
  const provider = providerFromEnv(env);
  if (provider) {
    fromEnv.provider = provider;
    if (resolveApiKey(env, provider)) fromEnv.aiEnabled = true;
  }
  if (env.DOCFORGE_CACHE_DIR) fromEnv.cacheDir = env.DOCFORGE_CACHE_DIR;
  const timeout = Number(env.DOCFORGE_TIMEOUT_MS);
  if (Number.isFinite(timeout) && timeout > 0) fromEnv.requestTimeoutMs = timeout;
  return fromEnv;
}

/**
 * Merge defaults + environment + explicit overrides into a resolved config.
 *
 * Precedence, lowest to highest: defaults → environment → explicit overrides.
 * Use {@link resolveConfig} when a config file should also be layered in.
 */
export function loadConfig(
  env: EnvLike = {},
  overrides: Partial<DocForgeConfig> = {}
): DocForgeConfig {
  return resolveConfig({ env, overrides }).config;
}

export interface LoadConfigInput {
  env?: EnvLike;
  /** Raw contents of `docforge.config.json`, when one was found. */
  fileContents?: string | undefined;
  overrides?: Partial<DocForgeConfig>;
}

export interface ResolvedConfig {
  config: DocForgeConfig;
  /** Problems found while parsing the config file. */
  issues: string[];
  /** Why AI, a key or a model is not used. Of no interest to an offline run. */
  aiIssues: string[];
  /** True when a config file actually contributed settings. */
  usedFile: boolean;
  /**
   * The model as the user configured it, undefined when the choice was left to
   * DocForge. `config.model` always holds the id that will be used.
   */
  configuredModel: string | undefined;
}

/**
 * Decide on a provider.
 *
 * Naming one (DOCFORGE_PROVIDER) always wins, then a key made for DocForge that
 * says whose it is. Finding a vendor key in the environment is only a hint - many
 * machines have several - so it must not overrule a provider the config file
 * names and has a key for.
 */
function resolveProvider(env: EnvLike, fromFile: AiProvider | undefined): AiProvider | undefined {
  const named = namedProvider(env);
  if (named) return named;
  const own = env.DOCFORGE_API_KEY ? providerOfKey(env.DOCFORGE_API_KEY) : undefined;
  if (own) return own;
  if (fromFile && resolveApiKey(env, fromFile)) return fromFile;
  return providerFromEnv(env) ?? fromFile;
}

/**
 * Whether AI may be used at all.
 *
 * A key in the environment is usually there for other tools, so it only means
 * "AI is possible". A project that says `"aiEnabled": false` is taken at its word;
 * DOCFORGE_AI is how a person overrules it.
 */
function resolveAiEnabled(
  env: EnvLike,
  fromFile: boolean | undefined,
  provider: AiProvider
): boolean {
  const chosen = aiSwitch(env);
  if (chosen !== undefined) return chosen;
  if (fromFile === false) return false;
  return Boolean(resolveApiKey(env, provider)) || (fromFile ?? DEFAULT_CONFIG.aiEnabled);
}

/**
 * Full resolution including a config file.
 *
 * Precedence, lowest to highest: defaults → config file → environment →
 * explicit overrides (CLI flags / editor settings). The environment beats the
 * file so that a checked-in project config never overrides a developer's own
 * machine-level credentials or model choice.
 */
export function resolveConfig(input: LoadConfigInput = {}): ResolvedConfig {
  const { config: fromFile, issues } =
    input.fileContents === undefined
      ? { config: {} as Partial<DocForgeConfig>, issues: [] as string[] }
      : parseConfigFile(input.fileContents);

  const env = input.env ?? {};
  const provider = resolveProvider(env, fromFile.provider);
  const merged: DocForgeConfig = {
    ...DEFAULT_CONFIG,
    model: '',
    ...fromFile,
    ...configFromEnv(env),
    ...(provider ? { provider } : {}),
    ...(input.overrides ?? {})
  };
  const aiEnabled =
    input.overrides?.aiEnabled ?? resolveAiEnabled(env, fromFile.aiEnabled, merged.provider);

  const configuredModel = merged.model.trim() || undefined;
  const choice = chooseModel(merged.provider, configuredModel);
  const aiOffByFile = fromFile.aiEnabled === false && !aiEnabled && aiSwitch(env) === undefined;

  return {
    config: { ...merged, aiEnabled, model: choice.model },
    issues,
    aiIssues: [
      ...apiKeyIssues(env, merged.provider),
      ...(aiOffByFile && resolveApiKey(env, merged.provider)
        ? [
            `AI is off, because ${CONFIG_FILE_NAME} says "aiEnabled": false. Change it there, or set DOCFORGE_AI=on for this machine.`
          ]
        : []),
      ...(choice.warning ? [choice.warning] : [])
    ],
    usedFile: Object.keys(fromFile).length > 0,
    configuredModel: choice.automatic ? undefined : configuredModel
  };
}
