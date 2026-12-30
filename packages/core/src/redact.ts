import { maskSecrets, type SecretKind } from './secrets';

/**
 * Credential redaction. Every provider error message, log line, and diagnostic
 * passes through here before it can reach a user-visible surface, so a leaked key
 * in an upstream error body never becomes a leaked key in the DocForge UI.
 *
 * How a credential is recognised is in `secrets.ts`. The difference is what
 * happens in doubt: a message is redacted, a question is not asked.
 */

const PLACEHOLDER = '[redacted]';

/** Replace anything that looks like a credential in `input`. */
export function redactSecrets(input: string): string {
  return maskSecrets(input).text;
}

/**
 * Redact a specific known secret by exact match, in addition to pattern rules.
 * Use when the host holds the key and wants a guarantee rather than a heuristic.
 */
export function redactKnownSecret(input: string, secret: string | undefined): string {
  const exact = secret && secret.length >= 8 ? input.split(secret).join(PLACEHOLDER) : input;
  return redactSecrets(exact);
}

/** True when `input` still contains something that looks like a credential. */
export function containsSecret(input: string): boolean {
  return maskSecrets(input).found.length > 0;
}

/** What {@link findCredentials} can recognise. Shown to the user, so plain words. */
export type CredentialKind = SecretKind;

/** Values that stand for a secret without being one. */
const STAND_IN =
  /^(?:\$\{?|%|<|\{\{|\*{3,}|x{4,}|\.{3,}|process\.|os\.|env\.|secrets?\.|your|my|example|sample|placeholder|changeme|redacted|\[redacted)/i;

/** The words that documentation uses for a password in an address. */
const EXAMPLE_PASSWORD = /^(?:pass(?:word|wd)?|pwd|pw|secret|token|user|x+|\.{3}|…)$/i;

/**
 * Which kinds of credential a text appears to contain. Used *before* text leaves
 * the machine, so - unlike {@link redactSecrets} - it has to be quiet about
 * ordinary prose: "password: required" is documentation, not a password.
 *
 * Only the kinds are returned, never the values, so a caller cannot leak a
 * secret while warning about it.
 */
export function findCredentials(input: string): CredentialKind[] {
  const kinds = new Set<CredentialKind>();
  for (const { kind, value } of maskSecrets(input).found) {
    if (kind === 'password in a connection string') {
      if (!EXAMPLE_PASSWORD.test(value) && !/[${<]/.test(value)) kinds.add(kind);
    } else if (kind === 'password or secret value') {
      // A real secret mixes letters and digits; a word or a path does not.
      const mixed = value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value);
      if (mixed && !STAND_IN.test(value)) kinds.add(kind);
    } else {
      kinds.add(kind);
    }
  }
  return [...kinds];
}
