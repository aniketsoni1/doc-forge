import { keyMismatch, providerOfKey, type ModelProvider } from '@dfg/core';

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
 * Move the key of an older version to the provider it names.
 *
 * The old slot never recorded which provider its key was for. A key that says so
 * itself is moved; any other key stays where it is and is not used, because
 * guessing is what sent keys to the wrong company. See {@link unassignedKeyFits}.
 */
async function moveSharedKey(secrets: SecretStore): Promise<void> {
  const shared = await secrets.get(SHARED_SLOT);
  if (!shared) return;
  const owner = providerOfKey(shared);
  if (!owner) return;
  if (!(await secrets.get(slotFor(owner)))) await secrets.store(slotFor(owner), shared);
  await secrets.delete(SHARED_SLOT);
}

/** The key for one provider, or undefined. Never a key that may be another's. */
export async function readKey(
  secrets: SecretStore,
  provider: ModelProvider
): Promise<string | undefined> {
  await moveSharedKey(secrets);
  return (await secrets.get(slotFor(provider))) || undefined;
}

/**
 * The providers an unassigned key of an older version could belong to, or
 * undefined when there is no such key. Only the user can say which one it is.
 */
export async function unassignedKeyFits(
  secrets: SecretStore
): Promise<ModelProvider[] | undefined> {
  await moveSharedKey(secrets);
  const shared = await secrets.get(SHARED_SLOT);
  if (!shared) return undefined;
  return PROVIDERS.filter((provider) => !keyMismatch(provider, shared));
}

/** The user said whose key it is. An existing key of that provider is kept. */
export async function assignOldKey(secrets: SecretStore, provider: ModelProvider): Promise<void> {
  const shared = await secrets.get(SHARED_SLOT);
  if (shared && !(await secrets.get(slotFor(provider)))) {
    await secrets.store(slotFor(provider), shared.trim());
  }
  await secrets.delete(SHARED_SLOT);
}

/** Forget the unassigned key of an older version. */
export async function dropOldKey(secrets: SecretStore): Promise<void> {
  await secrets.delete(SHARED_SLOT);
}

/** Save a key for one provider. It replaces an old key that could be the same one. */
export async function storeKey(
  secrets: SecretStore,
  provider: ModelProvider,
  key: string
): Promise<void> {
  await secrets.store(slotFor(provider), key.trim());
  const fits = await unassignedKeyFits(secrets);
  if (fits?.includes(provider)) await secrets.delete(SHARED_SLOT);
}

/** Remove the key of one provider, or every key including the old one. */
export async function clearKeys(secrets: SecretStore, provider?: ModelProvider): Promise<void> {
  if (provider) {
    await secrets.delete(slotFor(provider));
    return;
  }
  await secrets.delete(SHARED_SLOT);
  for (const each of PROVIDERS) await secrets.delete(slotFor(each));
}

/** Why a typed key cannot be right, or undefined when it may be. */
export function keyProblem(provider: ModelProvider, key: string): string | undefined {
  return key.trim() ? keyMismatch(provider, key) : 'Enter a key.';
}
