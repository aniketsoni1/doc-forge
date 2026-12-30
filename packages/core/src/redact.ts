/**
 * Credential redaction. Every provider error message, log line, and diagnostic
 * passes through here before it can reach a user-visible surface, so a leaked key
 * in an upstream error body never becomes a leaked key in the DocForge UI.
 *
 * Deliberately pattern-based and conservative: it is better to over-redact a
 * harmless string than to print a live key.
 */

const PLACEHOLDER = '[redacted]';

/** Ordered redaction rules. Each replaces the *secret* portion, keeping context. */
const RULES: ReadonlyArray<{ pattern: RegExp; replace: (match: string) => string }> = [
  // Vendor-prefixed keys: sk-..., sk-ant-..., ghp_..., xoxb-..., AIza...
  { pattern: /\bsk-ant-[A-Za-z0-9_-]{8,}/g, replace: () => PLACEHOLDER },
  { pattern: /\bsk-[A-Za-z0-9_-]{16,}/g, replace: () => PLACEHOLDER },
  { pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}/g, replace: () => PLACEHOLDER },
  { pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, replace: () => PLACEHOLDER },
  { pattern: /\bAIza[A-Za-z0-9_-]{20,}/g, replace: () => PLACEHOLDER },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, replace: () => PLACEHOLDER },
  { pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, replace: () => PLACEHOLDER },
  { pattern: /\bdapi[a-f0-9]{32}\b/g, replace: () => PLACEHOLDER },
  // user:password@ inside a connection string; the user name and host stay.
  {
    pattern: /:\/\/[^\s:/@]+:[^\s@/]{3,}@/g,
    replace: (m) => m.replace(/^(:\/\/[^:]+):.*@$/, `$1:${PLACEHOLDER}@`)
  },
  // Authorization / api-key headers, in plain text or JSON. The optional quote
  // after the header name is what makes `{"x-api-key": "…"}` match.
  {
    pattern: /(\b(?:authorization|x-api-key|api[_-]?key)\b["']?\s*[:=]\s*)(?:bearer\s+)?["']?[^\s"',;}]+/gi,
    replace: (m) => {
      const head = /^.*?[:=]\s*/.exec(m)?.[0] ?? '';
      return `${head}${PLACEHOLDER}`;
    }
  },
  // Generic credential-ish assignments: apiKey=…, api_key: "…", token = …
  // The name prefix is optional so a bare `apiKey` matches as well as `myApiKey`.
  {
    pattern: /(\b[A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|password)\b["']?\s*[:=]\s*)["']?[^\s"',;}]+/gi,
    replace: (m) => {
      const head = /^.*?[:=]\s*/.exec(m)?.[0] ?? '';
      return `${head}${PLACEHOLDER}`;
    }
  },
  // JWTs.
  { pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, replace: () => PLACEHOLDER }
];

/** Replace anything that looks like a credential in `input`. */
export function redactSecrets(input: string): string {
  let out = input;
  for (const rule of RULES) {
    out = out.replace(rule.pattern, (match) => rule.replace(match));
  }
  return out;
}

/**
 * Redact a specific known secret by exact match, in addition to pattern rules.
 * Use when the host holds the key and wants a guarantee rather than a heuristic.
 */
export function redactKnownSecret(input: string, secret: string | undefined): string {
  const patterned = redactSecrets(input);
  if (!secret || secret.length < 8) return patterned;
  return patterned.split(secret).join(PLACEHOLDER);
}

/** True when `input` still contains something that looks like a credential. */
export function containsSecret(input: string): boolean {
  return redactSecrets(input) !== input;
}

/** What {@link findCredentials} can recognise. Shown to the user, so plain words. */
export type CredentialKind =
  | 'API key'
  | 'access token'
  | 'private key'
  | 'cloud access key'
  | 'password in a connection string'
  | 'password or secret value';

const CREDENTIAL_SHAPES: ReadonlyArray<{ kind: CredentialKind; pattern: RegExp }> = [
  { kind: 'private key', pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  // The digit keeps hyphenated names such as "sk-learn-..." out.
  { kind: 'API key', pattern: /\bsk-(?=[A-Za-z_-]{0,80}\d)[A-Za-z0-9_-]{20,}/ },
  { kind: 'API key', pattern: /\bAIza[A-Za-z0-9_-]{30,}/ },
  { kind: 'access token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/ },
  { kind: 'access token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{20,}/ },
  { kind: 'access token', pattern: /\bdapi[a-f0-9]{32}\b/ },
  { kind: 'access token', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { kind: 'cloud access key', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { kind: 'password in a connection string', pattern: /:\/\/[^\s:/@]+:[^\s@/${<]{3,}@[^\s/]+/ }
];

// Starts at the word that matters. Matching the name in front of it as well would
// make the search quadratic, and a long dotted text would stop the editor.
const ASSIGNMENT =
  /(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)["']?\s{0,20}[:=]\s{0,20}["']?([^\s"',;}]{8,})/gi;

/** Values that stand for a secret without being one. */
const STAND_IN =
  /^(?:\$\{?|%|<|\{\{|\*{3,}|x{4,}|\.{3,}|process\.|os\.|env\.|secrets?\.|your|my|example|sample|placeholder|changeme|redacted|\[redacted)/i;

/**
 * Which kinds of credential a text appears to contain. Used *before* text leaves
 * the machine, so - unlike {@link redactSecrets} - it has to be quiet about
 * ordinary prose: "password: required" is documentation, not a password.
 *
 * Only the kinds are returned, never the values, so a caller cannot leak a
 * secret while warning about it.
 */
export function findCredentials(input: string): CredentialKind[] {
  const found = new Set<CredentialKind>();
  for (const { kind, pattern } of CREDENTIAL_SHAPES) {
    if (pattern.test(input)) found.add(kind);
  }
  for (const match of input.matchAll(ASSIGNMENT)) {
    const value = match[1] ?? '';
    // A real secret mixes letters and digits; a word or a path does not.
    if (/[A-Za-z]/.test(value) && /\d/.test(value) && !STAND_IN.test(value)) {
      found.add('password or secret value');
    }
  }
  return [...found];
}
