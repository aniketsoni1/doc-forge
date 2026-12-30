import { providerLabel, providerOfKey, type ModelProvider } from '@dfg/core';

/**
 * Where API keys live. One slot per provider, because one shared slot means that
 * switching the provider setting sends one company's key to the other.
 *
 * Free of `vscode` imports so the rules can be tested without an editor.
 */

/** The part of `vscode.SecretStorage` used here. */
export interface SecretStore {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

export const PROVIDERS: readonly ModelProvider[] = ['anthropic', 'openai'];

/** The single slot used up to version 0.2.1. */
const SHARED_SLOT = 'docforge.apiKey';

const slotFor = (provider: ModelProvider): string => `docforge.apiKey.${provider}`;

/**
 * The key for one provider.
 *
 * A key from the old shared slot is moved to the provider it names. A key that
 * does not name its provider stays where it is and keeps working with whichever
 * provider is configured, exactly as before.
 */
export async function readKey(
  secrets: SecretStore,
  provider: ModelProvider
): Promise<string | undefined> {
  const own = await secrets.get(slotFor(provider));
  if (own) return own;

  const shared = await secrets.get(SHARED_SLOT);
  if (!shared) return undefined;

  const owner = providerOfKey(shared);
  if (!owner) return shared;

  if (!(await secrets.get(slotFor(owner)))) await secrets.store(slotFor(owner), shared);
  await secrets.delete(SHARED_SLOT);
  return owner === provider ? shared : undefined;
}

/** Save a key for one provider and retire the shared slot. */
export async function storeKey(
  secrets: SecretStore,
  provider: ModelProvider,
  key: string
): Promise<void> {
  await secrets.store(slotFor(provider), key.trim());
  await secrets.delete(SHARED_SLOT);
}

export async function clearKeys(secrets: SecretStore): Promise<void> {
  await secrets.delete(SHARED_SLOT);
  for (const provider of PROVIDERS) await secrets.delete(slotFor(provider));
}

/** Why a typed key cannot be right, or undefined when it may be. */
export function keyProblem(provider: ModelProvider, key: string): string | undefined {
  const value = key.trim();
  if (!value) return 'Enter a key.';
  if (/\s/.test(value)) return 'A key has no spaces or line breaks.';
  const owner = providerOfKey(value);
  if (owner && owner !== provider) {
    return `This looks like a key for ${providerLabel(owner)}, not ${providerLabel(provider)}.`;
  }
  return undefined;
}
