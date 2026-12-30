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
 * Which provider an API key clearly belongs to. Only prefixes that a single
 * vendor uses are recognised; a bare `sk-` key is ambiguous and stays undefined.
 */
export function providerOfKey(key: string): ModelProvider | undefined {
  const value = key.trim();
  if (/^sk-ant-/.test(value)) return 'anthropic';
  if (/^sk-(?:proj|svcacct|admin)-/.test(value)) return 'openai';
  return undefined;
}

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
  const wanted = configured?.trim();
  if (!wanted) return { model: defaultModelFor(provider), automatic: true };

  const owner = providerOfModel(wanted);
  if (owner && owner !== provider) {
    const model = defaultModelFor(provider);
    return {
      model,
      automatic: true,
      warning: `Model "${wanted}" belongs to ${providerLabel(owner)}, but the provider is ${providerLabel(provider)}. Used "${model}" instead.`
    };
  }
  return { model: wanted, automatic: false };
}
