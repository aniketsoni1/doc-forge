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
  isAbortError,
  providerLabel,
  providerOfKey,
  redactKnownSecret,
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

/** Strip a single wrapping ``` fence if the model added one. */
function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fence = /^```[a-zA-Z]*\n([\s\S]*?)\n```$/.exec(trimmed);
  return fence?.[1] ?? trimmed;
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
  private readonly apiKey: string | undefined;
  private readonly model: string;
  /** True when the user left the choice of model to DocForge. */
  private readonly automaticModel: boolean;
  private readonly modelWarning: string | undefined;
  private readonly maxTokens: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ByokOptions = {}) {
    this.provider = options.provider ?? 'anthropic';
    this.apiKey = options.apiKey?.trim() || undefined;
    const choice = chooseModel(this.provider, options.model);
    this.model = choice.model;
    this.automaticModel = choice.automatic;
    this.modelWarning = choice.warning;
    this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /**
   * Set when the key clearly belongs to the other provider. Sending it would
   * hand one company's credential to another, so DocForge refuses instead.
   */
  private keyProblem(): string | undefined {
    const owner = this.apiKey ? providerOfKey(this.apiKey) : undefined;
    if (!owner || owner === this.provider) return undefined;
    return `The configured key is for ${providerLabel(owner)}, but the provider is ${providerLabel(this.provider)}. It was not sent.`;
  }

  capability(): Promise<Capability> {
    const problem = this.keyProblem();
    const available = Boolean(this.apiKey) && !problem && typeof this.fetchImpl === 'function';
    return Promise.resolve({
      id: this.id,
      available,
      label: available
        ? `BYO key (${this.provider}:${this.model})`
        : problem
          ? `BYO key (key does not match ${this.provider})`
          : 'BYO key (no API key configured)',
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
    const prompt = this.buildPrompt(spec);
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
        if (!replacement) throw err;
        warnings.push(
          `The default model "${model}" is no longer offered by ${providerLabel(this.provider)}. Used "${replacement}" instead.`
        );
        model = replacement;
        answer = await this.ask(prompt, model, signal);
      }

      const content = stripCodeFence(answer.text);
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
    if (!this.apiKey) throw new GeneratorUnavailableError(this.id, 'no API key configured');
    const problem = this.keyProblem();
    if (problem) throw new ProviderError('auth', problem, { generatorId: this.generatorId });
  }

  private ask(prompt: string, model: string, signal: AbortSignal): Promise<ChatAnswer> {
    return this.provider === 'anthropic'
      ? this.callAnthropic(prompt, model, signal)
      : this.callOpenAI(prompt, model, signal);
  }

  private async replacementModel(err: unknown, signal: AbortSignal): Promise<string | undefined> {
    if (!this.automaticModel) return undefined;
    if (!(err instanceof ProviderError) || err.providerCode !== 'unsupported_model') return undefined;
    try {
      return newestReplacement(await this.fetchModels(signal), this.model);
    } catch {
      // The original "model not found" explains the situation better than a
      // failure to list the alternatives.
      return undefined;
    }
  }

  private async fetchModels(signal: AbortSignal): Promise<ProviderModel[]> {
    const url =
      this.provider === 'anthropic'
        ? 'https://api.anthropic.com/v1/models?limit=100'
        : 'https://api.openai.com/v1/models';
    const res = await this.fetchImpl(url, { method: 'GET', signal, headers: this.headers() });
    if (!res.ok) throw await this.httpError(res);
    return parseModelList(this.provider, await res.json());
  }

  private headers(): Record<string, string> {
    const key = this.apiKey as string;
    return this.provider === 'anthropic'
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : { authorization: `Bearer ${key}` };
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

    const message = err instanceof Error ? err.message : String(err);
    if (/fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|network/i.test(message)) {
      return new ProviderError('network', `Could not reach ${this.provider}: ${message}`, {
        generatorId,
        cause: err
      });
    }
    return new ProviderError('unknown', message, { generatorId, cause: err });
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
    const detail = redactKnownSecret(failure.detail, this.apiKey).slice(0, 300);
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

  private buildPrompt(spec: DocSpec): string {
    // A rewrite prompt is already complete. Adding "produce a Markdown document,
    // tone neutral, length medium" would contradict "correct only the grammar".
    if (spec.intent === 'rewrite') return spec.prompt;

    const format =
      spec.format === 'html' ? 'a complete, valid HTML5 document' : 'a Markdown document';
    const bits = [
      `Produce ${format} for the following request.`,
      `Tone: ${spec.tone}. Length: ${spec.length}.`,
      spec.template ? `Follow the conventions of a "${spec.template}".` : '',
      'Output ONLY the document. No preamble, no explanation, no surrounding code fences.',
      '',
      `Request: ${spec.prompt}`
    ];
    return bits.filter(Boolean).join('\n');
  }

  private async callAnthropic(
    prompt: string,
    model: string,
    signal: AbortSignal
  ): Promise<ChatAnswer> {
    const res = await this.fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', ...this.headers() },
      body: JSON.stringify({
        model,
        max_tokens: this.maxTokens,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) throw await this.httpError(res);
    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
      stop_reason?: string | null;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (data.stop_reason === 'refusal') throw this.declined();
    const text = (data.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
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
    const res = await this.fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', ...this.headers() },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) throw await this.httpError(res);
    const data = (await res.json()) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: { content?: string | null; refusal?: string | null };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const choice = data.choices?.[0];
    if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal) {
      throw this.declined();
    }
    const exact =
      typeof data.usage?.prompt_tokens === 'number' &&
      typeof data.usage.completion_tokens === 'number';
    return {
      text: choice?.message?.content ?? '',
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
