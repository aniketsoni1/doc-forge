import type {
  Capability,
  DocResult,
  DocSpec,
  GenerateOptions,
  Generator
} from '@dfg/core';
import {
  GeneratorUnavailableError,
  ProviderError,
  chooseModel,
  classifyHttpFailure,
  documentPrompt,
  isAbortError,
  keyMismatch,
  providerLabel,
  redactKnownSecret,
  stripWrappingFence,
  type ModelProvider
} from '@dfg/core';
import { estimateCostUsd, estimateTokens, priceFor } from '@dfg/reporting';
import { newestReplacement, parseModelList, type ProviderModel } from './models';

export { type ProviderModel } from './models';

export type ByokProvider = ModelProvider;

export interface ByokOptions {
  provider?: ByokProvider;
  apiKey?: string;
  /** Leave empty to use a current model of the provider. */
  model?: string;
  /** Upper bound for the answer, including the tokens a model spends thinking. */
  maxTokens?: number;
  /** Abort an in-flight request after this many ms. Default 120000. */
  timeoutMs?: number;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * Current models think before they write, and that thinking counts towards the
 * limit. The previous limit of 2048 could be used up before the document was
 * finished. Every model Anthropic lists as active accepts this value.
 */
const DEFAULT_MAX_TOKENS = 16_000;
const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * The only two addresses a key is ever sent to. They are constants on purpose:
 * an address that comes from a setting, an environment variable or a project file
 * is an address that somebody else can choose.
 */
const API_ORIGIN: Readonly<Record<ByokProvider, string>> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com'
};

interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
  /** False when DocForge estimated the counts because the API omitted usage. */
  exact: boolean;
}

interface ChatAnswer {
  text: string;
  usage: ChatUsage;
  /** The provider stopped at its output limit, so the end is missing. */
  truncated: boolean;
}

/** What failures of the connection itself look like, in Node and in the editor. */
const NETWORK_FAILURE =
  /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|certificate|socket hang up|network/i;

/**
 * `fetch` reports every connection problem as "fetch failed" and hides the reason
 * - an unknown host, a refused connection, a certificate - in `cause`.
 */
function connectionDetail(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const { cause } = err as { cause?: { code?: unknown; message?: unknown } };
  const reason = [cause?.code, cause?.message].filter((part) => typeof part === 'string');
  return reason.length ? `${err.message} (${reason.join(': ')})` : err.message;
}

/** An answer is outside input: what should be a list may be anything. */
function listOf<T>(value: unknown): Array<T | undefined> {
  return Array.isArray(value) ? (value as T[]) : [];
}

/**
 * Combine the caller's cancellation signal with an internal timeout, so a hung
 * provider connection can never hang the host indefinitely.
 */
function withTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  return {
    signal: controller.signal,
    dispose: (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };
}

/**
 * Bring-your-own-key generator. Works in both the CLI and the extension. The key
 * is supplied by the host (SecretStorage / OS keychain / env) - never stored here.
 * Unavailable (not thrown) when no key is present, so the ladder falls through.
 */
export class ByokGenerator implements Generator {
  readonly id = 'byok';
  private readonly provider: ByokProvider;
  /** A real private field: it does not show up when somebody prints the object. */
  readonly #apiKey: string | undefined;
  private readonly model: string;
  /** True when the user left the choice of model to DocForge. */
  private readonly automaticModel: boolean;
  private readonly modelWarning: string | undefined;
  private readonly maxTokens: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ByokOptions = {}) {
    this.provider = options.provider ?? 'anthropic';
    this.#apiKey = options.apiKey?.trim() || undefined;
    const choice = chooseModel(this.provider, options.model);
    this.model = choice.model;
    this.automaticModel = choice.automatic;
    this.modelWarning = choice.warning;
    this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /**
   * Set when the key cannot belong to this provider. Sending it would hand one
   * company's credential to another, so DocForge refuses instead.
   */
  private keyProblem(): string | undefined {
    const mismatch = this.#apiKey ? keyMismatch(this.provider, this.#apiKey) : undefined;
    return mismatch ? `${mismatch} The key was not sent.` : undefined;
  }

  capability(): Promise<Capability> {
    const problem = this.keyProblem();
    const available = Boolean(this.#apiKey) && !problem && typeof this.fetchImpl === 'function';
    const company = providerLabel(this.provider);
    return Promise.resolve({
      id: this.id,
      available,
      label: available
        ? `${company} · ${this.model} (your API key)`
        : problem
          ? `${company} (the key does not fit)`
          : `${company} (no API key)`,
      detail: available
        ? undefined
        : (problem ??
          'Run DocForge: Set API Key, or set DOCFORGE_API_KEY, ANTHROPIC_API_KEY or OPENAI_API_KEY for the CLI'),
      requiresNetwork: true,
      features: {
        cancellation: true,
        costReporting: true,
        modelDiscovery: true,
        systemPrompt: true,
        offline: false
      }
    });
  }

  async generate(spec: DocSpec, options: GenerateOptions = {}): Promise<DocResult> {
    this.requireUsableKey();
    const prompt = documentPrompt(spec);
    const warnings: string[] = this.modelWarning ? [this.modelWarning] : [];
    const { signal, dispose } = withTimeout(options.signal, this.timeoutMs);

    try {
      let model = this.model;
      let answer: ChatAnswer;
      try {
        answer = await this.ask(prompt, model, signal);
      } catch (err) {
        // The default of an old release will be retired one day. When - and only
        // when - the user left the choice to DocForge, ask the provider for a
        // current model of the same family instead of failing.
        const replacement = await this.replacementModel(err, signal);
        if (typeof replacement !== 'string') throw replacement;
        warnings.push(
          `The default model "${model}" is no longer offered by ${providerLabel(this.provider)}. Used "${replacement}" instead.`
        );
        model = replacement;
        answer = await this.ask(prompt, model, signal);
      }

      const content = stripWrappingFence(answer.text);
      if (!content.trim()) {
        throw new ProviderError(
          'invalid_response',
          answer.truncated
            ? `The provider used its whole output limit of ${this.maxTokens} tokens without writing any text.`
            : 'The provider returned an empty document.',
          { generatorId: this.generatorId }
        );
      }
      if (answer.truncated) {
        warnings.push(
          'The text was cut off at the output limit of the model, so the end is missing. Ask for a shorter document or split the request.'
        );
      }

      // When the API omits usage, fall back to an estimate - and say so, so the
      // host can label the number rather than presenting it as measured.
      const resolved: ChatUsage = answer.usage.exact
        ? answer.usage
        : {
            inputTokens: estimateTokens(prompt),
            outputTokens: estimateTokens(content),
            exact: false
          };

      const price = priceFor(this.provider, model);
      const costUsd = price
        ? estimateCostUsd(resolved.inputTokens, resolved.outputTokens, price)
        : undefined;

      return {
        content,
        format: spec.format,
        generatorUsed: this.generatorId,
        warnings,
        meta: {
          tokens: resolved.inputTokens + resolved.outputTokens,
          inputTokens: resolved.inputTokens,
          outputTokens: resolved.outputTokens,
          exactUsage: resolved.exact,
          model,
          ...(answer.truncated ? { truncated: true } : {}),
          ...(costUsd === undefined ? {} : { costUsd })
        }
      };
    } catch (err) {
      throw this.asProviderError(err, options.signal);
    } finally {
      dispose();
    }
  }

  /**
   * The models this key can use, newest first. Used by "Choose Model" and to
   * replace a default that has been retired. This is a network call, so hosts
   * only make it when the user asks for it.
   */
  async listModels(options: { signal?: AbortSignal } = {}): Promise<ProviderModel[]> {
    this.requireUsableKey();
    const { signal, dispose } = withTimeout(options.signal, this.timeoutMs);
    try {
      return await this.fetchModels(signal);
    } catch (err) {
      throw this.asProviderError(err, options.signal);
    } finally {
      dispose();
    }
  }

  private get generatorId(): string {
    return `${this.id}:${this.provider}`;
  }

  private requireUsableKey(): void {
    if (!this.#apiKey) throw new GeneratorUnavailableError(this.id, 'no API key configured');
    const problem = this.keyProblem();
    if (problem) throw new ProviderError('auth', problem, { generatorId: this.generatorId });
  }

  private ask(prompt: string, model: string, signal: AbortSignal): Promise<ChatAnswer> {
    return this.provider === 'anthropic'
      ? this.callAnthropic(prompt, model, signal)
      : this.callOpenAI(prompt, model, signal);
  }

  /**
   * A current model to use instead of one that is gone, or the error to report.
   * When the user chose the model, the choice stays with the user, and the error
   * names the models the key can use.
   */
  private async replacementModel(err: unknown, signal: AbortSignal): Promise<string | unknown> {
    if (!(err instanceof ProviderError) || err.providerCode !== 'unsupported_model') return err;
    let models: ProviderModel[];
    try {
      models = await this.fetchModels(signal);
    } catch {
      // The original "model not found" explains the situation better than a
      // failure to list the alternatives.
      return err;
    }
    const replacement = this.automaticModel ? newestReplacement(models, this.model) : undefined;
    if (replacement) return replacement;

    const usable = models.filter((model) => !model.retiresOn).slice(0, 4);
    if (usable.length === 0) return err;
    return new ProviderError(
      'unsupported_model',
      `${err.message} Models this key can use: ${usable.map((model) => model.id).join(', ')}.`,
      { generatorId: this.generatorId, ...(err.status === undefined ? {} : { status: err.status }) }
    );
  }

  private async fetchModels(signal: AbortSignal): Promise<ProviderModel[]> {
    const path = this.provider === 'anthropic' ? '/v1/models?limit=100' : '/v1/models';
    return parseModelList(this.provider, await this.request(path, signal));
  }

  /**
   * The one place where the key leaves the process.
   *
   * Redirects are refused: following one would send the text, and with an older
   * header the key as well, to an address DocForge has never heard of.
   */
  private async request(path: string, signal: AbortSignal, body?: object): Promise<unknown> {
    this.requireUsableKey();
    const key = this.#apiKey as string;
    const res = await this.fetchImpl(`${API_ORIGIN[this.provider]}${path}`, {
      method: body ? 'POST' : 'GET',
      signal,
      redirect: 'manual',
      headers: {
        // Both providers take the key here. HTTP clients drop this header by
        // themselves on the way to another host, which they do not do for
        // `x-api-key`, the header Anthropic used first.
        authorization: `Bearer ${key}`,
        ...(this.provider === 'anthropic' ? { 'anthropic-version': '2026-10-21' } : {}),
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });

    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new ProviderError(
        'network',
        `${providerLabel(this.provider)} answered with a redirect to another address. DocForge does not follow it, because your text would go there too.`,
        {
          generatorId: this.generatorId,
          recovery: 'Check whether a proxy, a VPN or a sign-in page is changing the connection.'
        }
      );
    }
    if (!res.ok) throw await this.httpError(res);
    return this.readJson(res);
  }

  /** Read an answer that should be JSON, and say so plainly when it is not. */
  private async readJson(res: Response): Promise<unknown> {
    let data: unknown;
    try {
      data = await res.json();
    } catch (err) {
      if (isAbortError(err)) throw err;
      data = undefined;
    }
    if (typeof data === 'object' && data !== null) return data;
    throw new ProviderError(
      'invalid_response',
      `${providerLabel(this.provider)} answered with something that is not JSON.`,
      {
        generatorId: this.generatorId,
        recovery:
          'A proxy, a firewall or a sign-in page may have answered instead of the provider. Check the connection and retry.'
      }
    );
  }

  /**
   * Translate transport and HTTP failures into a typed {@link ProviderError},
   * distinguishing a user cancellation from an internal timeout.
   */
  private asProviderError(err: unknown, callerSignal: AbortSignal | undefined): ProviderError {
    if (err instanceof ProviderError) return err;
    const generatorId = this.generatorId;

    if (isAbortError(err)) {
      return callerSignal?.aborted
        ? new ProviderError('cancelled', 'Generation was cancelled.', { generatorId, cause: err })
        : new ProviderError(
            'network',
            `The ${this.provider} request timed out after ${this.timeoutMs}ms.`,
            { generatorId, cause: err }
          );
    }

    // An HTTP client may quote the header it could not send, so the key is
    // removed by its value and not only by its form.
    const message = redactKnownSecret(connectionDetail(err), this.#apiKey);
    const cause = new Error(message);
    if (NETWORK_FAILURE.test(message)) {
      return new ProviderError('network', `Could not reach ${providerLabel(this.provider)}: ${message}`, {
        generatorId,
        cause
      });
    }
    return new ProviderError('unknown', message, { generatorId, cause });
  }

  /** Build a redacted, bounded error from a non-OK HTTP response. */
  private async httpError(res: Response): Promise<ProviderError> {
    let body: string;
    try {
      body = await res.text();
    } catch {
      // A body that cannot be read is not worth failing over; the status code
      // already carries the actionable part of the error.
      body = '';
    }
    const failure = classifyHttpFailure(res.status, body);
    // Provider error bodies can echo request context, so redact and truncate
    // before the text is allowed anywhere near a log or a notification.
    const detail = redactKnownSecret(failure.detail, this.#apiKey).slice(0, 300);
    return new ProviderError(
      failure.code,
      `${providerLabel(this.provider)} API error ${res.status}${detail ? `: ${detail}` : ''}`,
      {
        generatorId: this.generatorId,
        status: res.status,
        ...(failure.recovery ? { recovery: failure.recovery } : {})
      }
    );
  }

  private async callAnthropic(
    prompt: string,
    model: string,
    signal: AbortSignal
  ): Promise<ChatAnswer> {
    const data = (await this.request('/v1/messages', signal, {
      model,
      max_tokens: this.maxTokens,
      messages: [{ role: 'user', content: prompt }]
    })) as {
      content?: unknown;
      stop_reason?: string | null;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (data.stop_reason === 'refusal') throw this.declined();
    const text = listOf<{ type?: string; text?: unknown }>(data.content)
      .map((block) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
      .join('');
    const exact =
      typeof data.usage?.input_tokens === 'number' && typeof data.usage.output_tokens === 'number';
    return {
      text,
      truncated:
        data.stop_reason === 'max_tokens' || data.stop_reason === 'model_context_window_exceeded',
      usage: {
        inputTokens: data.usage?.input_tokens ?? 0,
        outputTokens: data.usage?.output_tokens ?? 0,
        exact
      }
    };
  }

  private async callOpenAI(
    prompt: string,
    model: string,
    signal: AbortSignal
  ): Promise<ChatAnswer> {
    const data = (await this.request('/v1/chat/completions', signal, {
      model,
      messages: [{ role: 'user', content: prompt }]
    })) as {
      choices?: unknown;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const choice = listOf<{
      finish_reason?: string | null;
      message?: { content?: unknown; refusal?: string | null };
    }>(data.choices)[0];
    if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal) {
      throw this.declined();
    }
    const exact =
      typeof data.usage?.prompt_tokens === 'number' &&
      typeof data.usage.completion_tokens === 'number';
    return {
      text: typeof choice?.message?.content === 'string' ? choice.message.content : '',
      truncated: choice?.finish_reason === 'length',
      usage: {
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
        exact
      }
    };
  }

  private declined(): ProviderError {
    return new ProviderError(
      'content_rejected',
      `${providerLabel(this.provider)} declined to answer this prompt.`,
      { generatorId: this.generatorId }
    );
  }
}

export function createByokGenerator(options?: ByokOptions): ByokGenerator {
  return new ByokGenerator(options);
}
