import { redactSecrets } from './redact';

/** Base class for all DocForge errors so hosts can branch on `.code`. */
export class DocForgeError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DocForgeError';
    this.code = code;
  }
}

/** Raised when a generator was asked to run but is not available. */
export class GeneratorUnavailableError extends DocForgeError {
  constructor(generatorId: string, detail?: string) {
    super(
      'generator_unavailable',
      `Generator "${generatorId}" is not available${detail ? `: ${detail}` : ''}.`
    );
    this.name = 'GeneratorUnavailableError';
  }
}

/** Raised when produced output fails validation (lint/sanitize/parse). */
export class DocValidationError extends DocForgeError {
  readonly issues: string[];
  constructor(issues: string[]) {
    super('doc_validation_failed', `Generated document failed validation: ${issues.join('; ')}`);
    this.name = 'DocValidationError';
    this.issues = issues;
  }
}

/**
 * The closed set of reasons a generator can fail. Every provider adapter maps its
 * native failures onto one of these, so hosts can react - and users can be told
 * *why* a fallback happened - without string-matching provider messages.
 */
export type ProviderErrorCode =
  | 'auth'
  | 'billing'
  | 'rate_limit'
  | 'network'
  | 'unsupported_model'
  | 'context_too_large'
  | 'invalid_response'
  | 'cancelled'
  | 'unavailable'
  | 'content_rejected'
  | 'unknown';

/** Short, actionable guidance shown alongside each failure. */
const RECOVERY: Record<ProviderErrorCode, string> = {
  auth: 'Check the API key (DocForge: Set API Key, or the *_API_KEY environment variable).',
  billing:
    'The provider account has no credit left or reached a spend limit. Check billing in the provider console; the built-in templates keep working.',
  rate_limit: 'Wait and retry, or switch to another provider.',
  network: 'Check the network connection; DocForge still works offline with built-in templates.',
  unsupported_model:
    'Run DocForge: Choose Model, or clear docforge.model to use the current default (CLI: --model or DOCFORGE_MODEL).',
  context_too_large: 'Shorten the prompt or request a shorter document.',
  invalid_response:
    'The provider returned something DocForge could not use; retry or switch provider.',
  cancelled: 'Cancelled - nothing was written.',
  unavailable: 'This generator is not usable right now; DocForge will try the next one.',
  content_rejected: 'The provider declined this prompt; rephrase and retry.',
  unknown: 'Retry, or run DocForge: Run Diagnostics for details.'
};

/** Whether retrying the same generator could plausibly succeed. */
const RETRYABLE: ReadonlySet<ProviderErrorCode> = new Set<ProviderErrorCode>([
  'rate_limit',
  'network',
  'unavailable',
  'unknown'
]);

export interface ProviderErrorOptions {
  /** Stable id of the generator that failed, e.g. `byok:anthropic`. */
  generatorId: string;
  /** HTTP status, when the failure came from an HTTP provider. */
  status?: number;
  cause?: unknown;
  /** Override the default recovery hint. */
  recovery?: string;
}

/**
 * What went wrong underneath, without anything that looks like a credential.
 *
 * Printing an error prints its `cause` as well, and an HTTP client may quote the
 * header it could not send. The original object is therefore not kept.
 */
function safeCause(cause: unknown): Error | undefined {
  if (cause === undefined) return undefined;
  const text = cause instanceof Error ? cause.message : String(cause);
  const copy = new Error(redactSecrets(text));
  if (cause instanceof Error) copy.name = cause.name;
  return copy;
}

/**
 * A generator failure with a machine-readable cause. The message is redacted on
 * construction, so a `ProviderError` is always safe to log or show to the user.
 */
export class ProviderError extends DocForgeError {
  readonly providerCode: ProviderErrorCode;
  readonly generatorId: string;
  readonly status: number | undefined;
  readonly retryable: boolean;
  readonly recovery: string;

  constructor(code: ProviderErrorCode, message: string, options: ProviderErrorOptions) {
    super(`provider_${code}`, redactSecrets(message), { cause: safeCause(options.cause) });
    this.name = 'ProviderError';
    this.providerCode = code;
    this.generatorId = options.generatorId;
    this.status = options.status;
    this.retryable = RETRYABLE.has(code);
    this.recovery = options.recovery ?? RECOVERY[code];
  }

  /** One line combining what failed with what to do about it. */
  describe(): string {
    return `${this.message} ${this.recovery}`;
  }
}

/** Map an HTTP status from a chat-completions style API onto a provider code. */
export function providerCodeFromStatus(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status === 404) return 'unsupported_model';
  if (status === 413 || status === 422) return 'context_too_large';
  if (status >= 500) return 'unavailable';
  if (status === 400) return 'invalid_response';
  return 'unknown';
}

/** What an HTTP failure means, and how the user can get out of it. */
export interface HttpFailure {
  code: ProviderErrorCode;
  /** The provider's own sentence, when the body has one. Not redacted yet. */
  detail: string;
  /** A more specific hint than the default for the code, when one helps. */
  recovery?: string;
}

/** Codes that mean "no money or no quota": waiting and retrying cannot help. */
const BILLING_CODES: ReadonlySet<string> = new Set([
  'billing_error',
  'insufficient_quota',
  'credit_balance_exhausted',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'api_key_spend_limit_exceeded',
  'organization_usage_limit_exceeded',
  'billing_hard_limit_reached',
  'enforced_spend_limit_reached'
]);

/** Read the symbolic codes out of an Anthropic or OpenAI error body. */
function errorSymbols(body: string): { symbols: string[]; message: string } {
  try {
    const parsed = JSON.parse(body) as {
      error?: {
        type?: unknown;
        code?: unknown;
        message?: unknown;
        details?: { error_code?: unknown } | null;
      };
    } | null;
    const error = parsed?.error;
    if (typeof error !== 'object' || error === null) return { symbols: [], message: '' };
    return {
      symbols: [error.code, error.details?.error_code, error.type].filter(
        (value): value is string => typeof value === 'string'
      ),
      message: typeof error.message === 'string' ? error.message : ''
    };
  } catch {
    // Proxies and gateways answer with HTML or plain text; the status is all
    // there is to go on.
    return { symbols: [], message: '' };
  }
}

/**
 * Work out what an HTTP failure means from the status *and* the body.
 *
 * The status alone is misleading in exactly the cases people hit most: a 429 is
 * a rate limit or an empty account, and a 400 is a prompt that is too long, an
 * empty account or a rejected parameter. Telling somebody without credit to
 * "wait and retry" sends them the wrong way.
 */
export function classifyHttpFailure(status: number, body: string): HttpFailure {
  const { symbols, message } = errorSymbols(body);
  const detail = message || body;
  const has = (code: string): boolean => symbols.includes(code);

  if (status === 402 || symbols.some((code) => BILLING_CODES.has(code))) {
    return { code: 'billing', detail };
  }
  if (has('model_not_found')) return { code: 'unsupported_model', detail };
  if (has('context_length_exceeded') || has('request_too_large')) {
    return { code: 'context_too_large', detail };
  }
  if (has('content_policy_violation') || has('content_filter')) {
    return { code: 'content_rejected', detail };
  }

  // A key for a whole organisation needs a workspace id with every request.
  if (/not scoped to a workspace/i.test(message)) {
    return {
      code: 'auth',
      detail,
      recovery: 'Create a key that is scoped to one workspace, then run DocForge: Set API Key.'
    };
  }

  if (status === 400) {
    if (/credit balance is too low|usage limits|spend limit/i.test(message)) {
      return { code: 'billing', detail };
    }
    if (/prompt is too long|maximum context length|exceeds? the context/i.test(message)) {
      return { code: 'context_too_large', detail };
    }
    return {
      code: 'invalid_response',
      detail,
      recovery:
        'The provider rejected the request itself, so retrying will not help. Read the detail above, then check the provider and model settings.'
    };
  }
  return { code: providerCodeFromStatus(status), detail };
}

/** True when an unknown thrown value represents an abort or timeout. */
export function isAbortError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

/**
 * Normalize any thrown value into a {@link ProviderError} so that every failure
 * the ladder records carries a code rather than a bare string.
 */
export function toProviderError(err: unknown, generatorId: string): ProviderError {
  if (err instanceof ProviderError) return err;
  if (isAbortError(err)) {
    return new ProviderError('cancelled', 'Generation was cancelled.', { generatorId, cause: err });
  }
  if (err instanceof GeneratorUnavailableError) {
    return new ProviderError('unavailable', err.message, { generatorId, cause: err });
  }
  if (err instanceof DocValidationError) {
    return new ProviderError('invalid_response', err.message, { generatorId, cause: err });
  }
  const message = err instanceof Error ? err.message : String(err);
  // `fetch` surfaces connectivity problems as an opaque TypeError.
  const code: ProviderErrorCode = /fetch failed|network|ENOTFOUND|ECONNREFUSED|EAI_AGAIN/i.test(
    message
  )
    ? 'network'
    : 'unknown';
  return new ProviderError(code, message || 'Unknown generator failure.', {
    generatorId,
    cause: err
  });
}
