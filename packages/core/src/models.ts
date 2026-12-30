/**
 * Which model each bring-your-own-key provider uses when the user has not
 * chosen one, plus the few facts DocForge needs to avoid sending a request that
 * can only fail.
 *
 * Model ids are retired by the providers on their own schedule, so a hard-coded
 * id is always a default with an expiry date. Keeping it in exactly one place -
 * and letting the generator ask the provider for a current model when the
 * default has disappeared - is what stops an old release from breaking.
 */

export type ModelProvider = 'anthropic' | 'openai';

/** Checked against the providers' model and deprecation pages on 2026-12-29. */
export const DEFAULT_MODELS: Readonly<Record<ModelProvider, string>> = {
  anthropic: 'claude-sonnet-5-6',
  openai: 'gpt-6-luna'
};

/** The model used for a provider when none is configured. */
export function defaultModelFor(provider: ModelProvider): string {
  return DEFAULT_MODELS[provider];
}

/** Human-facing provider name. */
export function providerLabel(provider: ModelProvider): string {
  return provider === 'anthropic' ? 'Anthropic' : 'OpenAI';
}

/**
 * Which provider a model id clearly belongs to. Returns undefined when the id
 * does not say, in which case the caller must not guess.
 */
export function providerOfModel(model: string): ModelProvider | undefined {
  const id = model.trim().toLowerCase();
  if (/^claude-/.test(id)) return 'anthropic';
  if (/^(?:gpt-|chatgpt-|o\d)/.test(id)) return 'openai';
  return undefined;
}

/**
 * Prefixes that a single service gives to its keys. The list is not there to
 * accept keys but to refuse them: a key that was copied into the wrong place
 * must not be sent to a company it does not belong to.
 */
const KEY_OWNERS: ReadonlyArray<{ owner: string; provider?: ModelProvider; pattern: RegExp }> = [
  { owner: 'Anthropic', provider: 'anthropic', pattern: /^sk-ant-/ },
  { owner: 'OpenAI', provider: 'openai', pattern: /^sk-(?:proj|svcacct|None)-/ },
  { owner: 'OpenRouter', pattern: /^sk-or-/ },
  { owner: 'Google', pattern: /^AIza/ },
  { owner: 'GitHub', pattern: /^(?:gh[pousr]_|github_pat_)/ },
  { owner: 'GitLab', pattern: /^glpat-/ },
  { owner: 'Groq', pattern: /^gsk_/ },
  { owner: 'xAI', pattern: /^xai-/ },
  { owner: 'Hugging Face', pattern: /^hf_/ },
  { owner: 'Perplexity', pattern: /^pplx-/ },
  { owner: 'AWS', pattern: /^(?:AKIA|ASIA)[A-Z0-9]{16}$/ },
  { owner: 'Slack', pattern: /^xox[abprs]-/ },
  { owner: 'npm', pattern: /^npm_/ },
  { owner: 'Databricks', pattern: /^dapi[a-f0-9]{8}/ }
];

/**
 * Which provider an API key clearly belongs to. Only prefixes that a single
 * vendor uses are recognised; a bare `sk-` key is ambiguous and stays undefined.
 */
export function providerOfKey(key: string): ModelProvider | undefined {
  const value = key.trim();
  return KEY_OWNERS.find((entry) => entry.pattern.test(value))?.provider;
}

/** True for text that has the form of an API key, whoever it belongs to. */
export function looksLikeKey(value: string): boolean {
  const text = value.trim();
  return text.startsWith('sk-') || KEY_OWNERS.some((entry) => entry.pattern.test(text));
}

/**
 * Why a key must not be sent to a provider, or undefined when it may.
 *
 * Checked in three places on purpose: when a key is typed, when it is read, and
 * directly before a request. The text never contains the key.
 */
export function keyMismatch(provider: ModelProvider, key: string): string | undefined {
  const value = key.trim();
  if (!value) return 'The key is empty.';
  // Anything else cannot be part of a key, and an HTTP client that refuses such
  // a header quotes its value - the key - in the error message.
  if (!/^[\x21-\x7e]+$/.test(value)) {
    return 'The key contains a space, a line break or a character that keys do not have. Copy it again.';
  }
  if (/^sk-(?:ant-)?admin/.test(value)) {
    return 'This is an admin key. It manages an organisation and cannot write texts, so DocForge does not need it. Create an ordinary API key.';
  }
  const label = providerLabel(provider);
  const known = KEY_OWNERS.find((entry) => entry.pattern.test(value));
  if (known) {
    return known.provider === provider
      ? undefined
      : `This looks like a key for ${known.owner}, not for ${label}.`;
  }
  if (provider === 'anthropic' && value.startsWith('sk-')) {
    return 'Keys for Anthropic start with "sk-ant-", so this one belongs to another service, most likely OpenAI.';
  }
  return undefined;
}

/** What a model id can look like, including fine-tuned ones such as `ft:gpt-…:org::id`. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/;

export interface ModelChoice {
  /** The model id to send. */
  model: string;
  /** True when the user did not choose a model, so DocForge may pick another. */
  automatic: boolean;
  /** Set when the configured model had to be ignored. */
  warning?: string;
}

/**
 * Decide which model id to send.
 *
 * An empty setting means "automatic". A model that clearly belongs to the other
 * provider is not sent: that request can only fail, and it is exactly what
 * happens when somebody switches provider and forgets the model setting.
 */
export function chooseModel(provider: ModelProvider, configured?: string): ModelChoice {
  const model = defaultModelFor(provider);
  const wanted = configured?.trim();
  if (!wanted) return { model, automatic: true };
  const instead = (reason: string): ModelChoice => ({
    model,
    automatic: true,
    warning: `${reason} Used "${model}" instead.`
  });

  // The model id is shown in labels and logs and travels in the request, so a
  // key pasted into the wrong setting stops here, and nothing may repeat it.
  if (looksLikeKey(wanted)) {
    return instead(
      'The model setting contains what looks like an API key. Remove it there and replace that key.'
    );
  }
  if (!MODEL_ID.test(wanted)) return instead('The model setting does not contain a model id.');

  const owner = providerOfModel(wanted);
  if (owner && owner !== provider) {
    return instead(
      `Model "${wanted}" belongs to ${providerLabel(owner)}, but the provider is ${providerLabel(provider)}.`
    );
  }
  return { model: wanted, automatic: false };
}
