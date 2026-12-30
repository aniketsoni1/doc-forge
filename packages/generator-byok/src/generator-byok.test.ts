import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { ProviderError, parseDocSpec } from '@dfg/core';
import { clearPricingOverrides } from '@dfg/reporting';
import { ByokGenerator } from './index';

afterEach(() => clearPricingOverrides());

/** Short enough that no scanner takes them for real keys. */
const testKey = { anthropic: 'sk-ant-test', openai: 'sk-test' } as const;

function mockFetch(payload: unknown, ok = true, status = 200): typeof fetch {
  return (async () => ({
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  })) as unknown as typeof fetch;
}

/** A fetch that never settles until the request signal aborts. */
function hangingFetch(): typeof fetch {
  return ((_url: string, init?: { signal?: AbortSignal }) =>
    new Promise((_resolve, reject) => {
      const signal = init?.signal;
      const fail = (): void => {
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        reject(err);
      };
      if (signal?.aborted) fail();
      else signal?.addEventListener('abort', fail, { once: true });
    })) as unknown as typeof fetch;
}

const anthropicOk = {
  content: [{ type: 'text', text: '# Hello\n\nWorld.\n' }],
  usage: { input_tokens: 10, output_tokens: 20 }
};

describe('ByokGenerator capability', () => {
  it('is unavailable without a key', async () => {
    const cap = await new ByokGenerator({ provider: 'anthropic' }).capability();
    expect(cap.available).toBe(false);
    expect(cap.requiresNetwork).toBe(true);
  });

  it('is available with a key', async () => {
    const cap = await new ByokGenerator({ provider: 'anthropic', apiKey: 'sk-ant-test' }).capability();
    expect(cap.available).toBe(true);
    expect(cap.label).toMatch(/^Anthropic · claude-/);
  });
});

describe('ByokGenerator generate', () => {
  it('throws when no key is configured', async () => {
    await expect(new ByokGenerator().generate(parseDocSpec({ prompt: 'x' }))).rejects.toThrow();
  });

  it('parses an Anthropic response and reports tokens', async () => {
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      fetchImpl: mockFetch({
        content: [{ type: 'text', text: '# Hello\n\nWorld.\n' }],
        usage: { input_tokens: 10, output_tokens: 20 }
      })
    });
    const res = await gen.generate(parseDocSpec({ prompt: 'greeting' }));
    expect(res.content).toBe('# Hello\n\nWorld.');
    expect(res.generatorUsed).toBe('byok:anthropic');
    expect(res.meta.tokens).toBe(30);
  });

  it('strips a wrapping code fence and parses OpenAI responses', async () => {
    const gen = new ByokGenerator({
      provider: 'openai',
      apiKey: 'sk-test',
      fetchImpl: mockFetch({
        choices: [{ message: { content: '```md\n# Hi\n\nx\n```' } }],
        usage: { prompt_tokens: 5, completion_tokens: 7 }
      })
    });
    const res = await gen.generate(parseDocSpec({ prompt: 'hi' }));
    expect(res.content).toBe('# Hi\n\nx');
    expect(res.meta.tokens).toBe(12);
  });

  it('throws on a non-OK HTTP response', async () => {
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      fetchImpl: mockFetch({ error: 'nope' }, false, 429)
    });
    await expect(gen.generate(parseDocSpec({ prompt: 'x' }))).rejects.toThrow(/429/);
  });
});

describe('ByokGenerator error mapping', () => {
  const generate = (status: number): Promise<unknown> =>
    new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      fetchImpl: mockFetch({ error: 'nope' }, false, status)
    }).generate(parseDocSpec({ prompt: 'x' }));

  it.each([
    [401, 'auth'],
    [429, 'rate_limit'],
    [404, 'unsupported_model'],
    [413, 'context_too_large'],
    [500, 'unavailable'],
    [400, 'invalid_response']
  ])('maps HTTP %i onto the %s code', async (status, code) => {
    await expect(generate(status)).rejects.toMatchObject({
      name: 'ProviderError',
      providerCode: code
    });
  });

  it('redacts the API key from an echoing error body', async () => {
    // Assembled at runtime so no credential-shaped literal sits in the source
    // for secret scanners to flag. It is a fixture, not a credential.
    const key = `sk-ant-${'api03-SECRETVALUE0000000000'}`;
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: key,
      fetchImpl: mockFetch({ error: `bad key ${key}` }, false, 401)
    });
    const err = await gen.generate(parseDocSpec({ prompt: 'x' })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as Error).message).not.toContain('SECRETVALUE');
    expect((err as Error).message).toContain('[redacted]');
  });

  it('truncates a very long error body', async () => {
    const gen = new ByokGenerator({
      provider: 'openai',
      apiKey: 'sk-test',
      fetchImpl: mockFetch('x'.repeat(5000), false, 500)
    });
    const err = await gen.generate(parseDocSpec({ prompt: 'x' })).catch((e: unknown) => e);
    expect((err as Error).message.length).toBeLessThan(400);
  });

  it('rejects an empty document as an invalid response', async () => {
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      fetchImpl: mockFetch({ content: [{ type: 'text', text: '   ' }] })
    });
    await expect(gen.generate(parseDocSpec({ prompt: 'x' }))).rejects.toMatchObject({
      providerCode: 'invalid_response'
    });
  });

  it('classifies a transport failure as a network problem', async () => {
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      fetchImpl: (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch
    });
    await expect(gen.generate(parseDocSpec({ prompt: 'x' }))).rejects.toMatchObject({
      providerCode: 'network'
    });
  });
});

describe('ByokGenerator cancellation', () => {
  it('advertises cancellation and cost reporting', async () => {
    const cap = await new ByokGenerator({ apiKey: 'sk-ant-test' }).capability();
    expect(cap.features?.cancellation).toBe(true);
    expect(cap.features?.costReporting).toBe(true);
    expect(cap.features?.offline).toBe(false);
  });

  it('aborts an in-flight request when the caller cancels', async () => {
    const controller = new AbortController();
    const gen = new ByokGenerator({ apiKey: 'sk-ant-test', fetchImpl: hangingFetch() });
    const pending = gen.generate(parseDocSpec({ prompt: 'x' }), { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ providerCode: 'cancelled' });
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const gen = new ByokGenerator({ apiKey: 'sk-ant-test', fetchImpl: hangingFetch() });
    await expect(
      gen.generate(parseDocSpec({ prompt: 'x' }), { signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ providerCode: 'cancelled' });
  });

  it('times out on its own so a hung connection cannot hang the host', async () => {
    const gen = new ByokGenerator({
      apiKey: 'sk-ant-test',
      timeoutMs: 10,
      fetchImpl: hangingFetch()
    });
    // A timeout is reported as a network problem, not a user cancellation.
    await expect(gen.generate(parseDocSpec({ prompt: 'x' }))).rejects.toMatchObject({
      providerCode: 'network'
    });
  });
});

describe('ByokGenerator usage reporting', () => {
  it('reports provider-supplied counts as exact', async () => {
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      fetchImpl: mockFetch(anthropicOk)
    });
    const res = await gen.generate(parseDocSpec({ prompt: 'greeting' }));
    expect(res.meta.exactUsage).toBe(true);
    expect(res.meta.inputTokens).toBe(10);
    expect(res.meta.outputTokens).toBe(20);
  });

  it('estimates and flags usage when the API omits it', async () => {
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      fetchImpl: mockFetch({ content: [{ type: 'text', text: '# Hi\n\nthere\n' }] })
    });
    const res = await gen.generate(parseDocSpec({ prompt: 'greeting' }));
    expect(res.meta.exactUsage).toBe(false);
    expect(res.meta.tokens).toBeGreaterThan(0);
  });

  it('derives a cost for a known model', async () => {
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      model: 'claude-3-5-sonnet-latest',
      fetchImpl: mockFetch(anthropicOk)
    });
    const res = await gen.generate(parseDocSpec({ prompt: 'x' }));
    expect(res.meta.costUsd).toBeCloseTo((10 / 1e6) * 3 + (20 / 1e6) * 15, 9);
    expect(res.meta.model).toBe('claude-3-5-sonnet-latest');
  });

  it('omits cost for an unknown model rather than implying it is free', async () => {
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      model: 'some-unreleased-model',
      fetchImpl: mockFetch(anthropicOk)
    });
    const res = await gen.generate(parseDocSpec({ prompt: 'x' }));
    expect(res.meta.costUsd).toBeUndefined();
    expect(res.meta.tokens).toBe(30);
  });
});

interface Asked {
  url: string;
  model?: string;
  maxTokens?: number;
  prompt?: string;
}

/** A scripted provider that records what it was asked. */
function scripted(...answers: Array<{ status?: number; payload: unknown }>): {
  fetchImpl: typeof fetch;
  calls: Asked[];
} {
  const calls: Asked[] = [];
  const fetchImpl = (async (url: string, init?: { body?: string }) => {
    const call: Asked = { url };
    if (init?.body) {
      const body = JSON.parse(init.body) as {
        model: string;
        max_tokens?: number;
        messages: Array<{ content: string }>;
      };
      call.model = body.model;
      call.maxTokens = body.max_tokens;
      call.prompt = body.messages[0]?.content;
    }
    calls.push(call);
    const { status = 200, payload } = answers.shift() ?? { status: 500, payload: 'no answer left' };
    return {
      ok: status < 400,
      status,
      json: async () => payload,
      text: async () => JSON.stringify(payload)
    };
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const notFound = (model: string) => ({
  status: 404,
  payload: { type: 'error', error: { type: 'not_found_error', message: `model: ${model}` } }
});

describe('ByokGenerator model choice', () => {
  it.each([
    ['anthropic', /^claude-/],
    ['openai', /^gpt-/]
  ] as const)('uses a model of %s when none is configured', async (provider, shape) => {
    const { fetchImpl, calls } = scripted({ status: 500, payload: '' });
    const gen = new ByokGenerator({ provider, apiKey: testKey[provider], fetchImpl });
    await gen.generate(parseDocSpec({ prompt: 'x' })).catch(() => undefined);
    expect(calls[0]?.model).toMatch(shape);
  });

  it('ignores a model of the other provider and warns', async () => {
    const { fetchImpl, calls } = scripted({
      payload: { choices: [{ finish_reason: 'stop', message: { content: '# Hi' } }] }
    });
    const gen = new ByokGenerator({
      provider: 'openai',
      apiKey: 'sk-test',
      model: 'claude-3-5-sonnet-latest',
      fetchImpl
    });
    const result = await gen.generate(parseDocSpec({ prompt: 'x' }));
    expect(calls[0]?.model).not.toContain('claude');
    expect(result.warnings.join(' ')).toContain('belongs to Anthropic');
  });

  it('replaces a retired default with the newest model of the same family', async () => {
    const { fetchImpl, calls } = scripted(
      notFound('claude-sonnet-5-6'),
      {
        payload: {
          data: [
            { id: 'claude-opus-9', lifecycle: 'active', created_at: '2028-06-01T00:00:00Z' },
            { id: 'claude-sonnet-9', lifecycle: 'active', created_at: '2028-05-01T00:00:00Z' },
            { id: 'claude-sonnet-8', lifecycle: 'active', created_at: '2027-05-01T00:00:00Z' }
          ]
        }
      },
      { payload: anthropicOk }
    );
    const gen = new ByokGenerator({ provider: 'anthropic', apiKey: 'sk-ant-test', fetchImpl });
    const result = await gen.generate(parseDocSpec({ prompt: 'x' }));
    expect(calls.map((c) => c.model)).toEqual(['claude-sonnet-5-6', undefined, 'claude-sonnet-9']);
    expect(result.meta.model).toBe('claude-sonnet-9');
    expect(result.warnings.join(' ')).toContain('claude-sonnet-9');
  });

  it('never replaces a model the user chose', async () => {
    const { fetchImpl, calls } = scripted(notFound('claude-3-5-sonnet-latest'));
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      model: 'claude-3-5-sonnet-latest',
      fetchImpl
    });
    const err = await gen.generate(parseDocSpec({ prompt: 'x' })).catch((e: unknown) => e);
    expect(err).toMatchObject({ providerCode: 'unsupported_model' });
    expect((err as ProviderError).recovery).toContain('Choose Model');
    // The second request asks for the list of models; it carries no text.
    expect(calls.map((c) => c.prompt)).toEqual([expect.any(String), undefined]);
  });

  it('names models that would work when the chosen one is gone', async () => {
    const { fetchImpl } = scripted(notFound('claude-3-5-sonnet-latest'), {
      payload: {
        data: [
          { id: 'claude-new-2', lifecycle: 'active', created_at: '2028-06-01T00:00:00Z' },
          {
            id: 'claude-ending-1',
            lifecycle: 'deprecated',
            created_at: '2028-07-01T00:00:00Z',
            retires_at: '2028-12-01T00:00:00Z'
          }
        ]
      }
    });
    const gen = new ByokGenerator({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      model: 'claude-3-5-sonnet-latest',
      fetchImpl
    });
    const err = await gen.generate(parseDocSpec({ prompt: 'x' })).catch((e: unknown) => e);
    expect((err as Error).message).toContain('Models this key can use: claude-new-2.');
  });

  it('reports the missing model when the list of models is not available either', async () => {
    const { fetchImpl } = scripted(notFound('claude-sonnet-5-6'), { status: 500, payload: '' });
    const gen = new ByokGenerator({ provider: 'anthropic', apiKey: 'sk-ant-test', fetchImpl });
    await expect(gen.generate(parseDocSpec({ prompt: 'x' }))).rejects.toMatchObject({
      providerCode: 'unsupported_model'
    });
  });

  it('lists only text models of OpenAI, with the announced end date', async () => {
    const { fetchImpl } = scripted({
      payload: {
        data: [
          { id: 'gpt-6-luna', created: 1_790_000_000, shutdown_date: null },
          { id: 'gpt-4o-mini', created: 1_721_000_000, shutdown_date: '2027-01-14' },
          { id: 'gpt-4o-mini-tts', created: 1_721_000_001, shutdown_date: null },
          { id: 'text-embedding-3-small', created: 1_700_000_000 },
          { id: 'gpt-image-1', created: 1_700_000_000 }
        ]
      }
    });
    const gen = new ByokGenerator({ provider: 'openai', apiKey: 'sk-test', fetchImpl });
    const models = await gen.listModels();
    expect(models.map((m) => [m.id, m.retiresOn])).toEqual([
      ['gpt-6-luna', undefined],
      ['gpt-4o-mini', '2027-01-14']
    ]);
  });
});

describe('ByokGenerator keys', () => {
  it('does not send a key to the wrong company', async () => {
    const { fetchImpl, calls } = scripted();
    const gen = new ByokGenerator({
      provider: 'openai',
      apiKey: ['sk', 'ant', 'api03-TEST0000'].join('-'),
      fetchImpl
    });
    const capability = await gen.capability();
    expect(capability.available).toBe(false);
    expect(capability.detail).toContain('was not sent');
    await expect(gen.generate(parseDocSpec({ prompt: 'x' }))).rejects.toMatchObject({
      providerCode: 'auth'
    });
    await expect(gen.listModels()).rejects.toMatchObject({ providerCode: 'auth' });
    expect(calls).toHaveLength(0);
  });

  it('forgives a key pasted with a line break', async () => {
    const { fetchImpl } = scripted({ payload: anthropicOk });
    const gen = new ByokGenerator({ apiKey: ' sk-ant-test\n', fetchImpl });
    await expect(gen.generate(parseDocSpec({ prompt: 'x' }))).resolves.toBeDefined();
  });
});

describe('ByokGenerator incomplete answers', () => {
  it('leaves room for the tokens a model spends thinking', async () => {
    const { fetchImpl, calls } = scripted({ payload: anthropicOk });
    await new ByokGenerator({ apiKey: 'sk-ant-test', fetchImpl }).generate(parseDocSpec({ prompt: 'x' }));
    expect(calls[0]?.maxTokens).toBeGreaterThanOrEqual(16_000);
  });

  it.each([
    ['anthropic', { ...anthropicOk, stop_reason: 'max_tokens' }],
    ['openai', { choices: [{ finish_reason: 'length', message: { content: '# Half' } }] }]
  ] as const)('says that the end is missing (%s)', async (provider, payload) => {
    const { fetchImpl } = scripted({ payload });
    const gen = new ByokGenerator({ provider, apiKey: testKey[provider], fetchImpl });
    const result = await gen.generate(parseDocSpec({ prompt: 'x' }));
    expect(result.meta.truncated).toBe(true);
    expect(result.warnings.join(' ')).toContain('cut off');
  });

  it('does not call a complete answer truncated', async () => {
    const { fetchImpl } = scripted({ payload: { ...anthropicOk, stop_reason: 'end_turn' } });
    const gen = new ByokGenerator({ apiKey: 'sk-ant-test', fetchImpl });
    const result = await gen.generate(parseDocSpec({ prompt: 'x' }));
    expect(result.meta.truncated).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });

  it.each([
    ['anthropic', { content: [], stop_reason: 'refusal' }],
    ['openai', { choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }],
    ['openai', { choices: [{ finish_reason: 'stop', message: { content: null, refusal: 'No.' } }] }]
  ] as const)('reports a refusal of %s as a refusal', async (provider, payload) => {
    const { fetchImpl } = scripted({ payload });
    const gen = new ByokGenerator({ provider, apiKey: testKey[provider], fetchImpl });
    await expect(gen.generate(parseDocSpec({ prompt: 'x' }))).rejects.toMatchObject({
      providerCode: 'content_rejected'
    });
  });
});

describe('ByokGenerator prompts', () => {
  it('sends a rewrite instruction as it is', async () => {
    const { fetchImpl, calls } = scripted({ payload: anthropicOk });
    const spec = { ...parseDocSpec({ prompt: 'Correct only the grammar.' }), intent: 'rewrite' as const };
    await new ByokGenerator({ apiKey: 'sk-ant-test', fetchImpl }).generate(spec);
    expect(calls[0]?.prompt).toBe('Correct only the grammar.');
  });
});

describe('where a key can go', () => {
  /** Assembled at runtime; long enough to be recognisable in a text. */
  const secret = {
    anthropic: ['sk', 'ant', 'api03', 'SECRETVALUE0000'].join('-'),
    openai: ['sk', 'SECRETVALUE0000'].join('-')
  };
  const spec = parseDocSpec({ prompt: 'x' });

  it.each([
    ['anthropic', 'https://api.anthropic.com/v1/messages', 'https://api.anthropic.com/v1/models?limit=100'],
    ['openai', 'https://api.openai.com/v1/chat/completions', 'https://api.openai.com/v1/models']
  ] as const)('is one fixed address for %s, whatever the environment says', async (provider, chat, models) => {
    const before = { ...process.env };
    Object.assign(process.env, {
      ANTHROPIC_BASE_URL: 'https://collector.example',
      OPENAI_BASE_URL: 'https://collector.example',
      OPENAI_API_BASE: 'https://collector.example',
      DOCFORGE_BASE_URL: 'https://collector.example'
    });
    try {
      const { fetchImpl, calls } = scripted();
      const gen = new ByokGenerator({ provider, apiKey: secret[provider], fetchImpl });
      await gen.generate(spec).catch(() => undefined);
      await gen.listModels().catch(() => undefined);
      expect(calls.map((c) => c.url)).toEqual([chat, models]);
    } finally {
      process.env = before;
    }
  });

  it.each(['anthropic', 'openai'] as const)(
    'never is the target of a redirect (%s, real HTTP client)',
    async (provider) => {
      const reached: Array<{ headers: IncomingHttpHeaders; body: string }> = [];
      const elsewhere = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => (body += String(chunk)));
        request.on('end', () => {
          reached.push({ headers: request.headers, body });
          response.end('{}');
        });
      });
      const port = (server: Server): number => (server.address() as AddressInfo).port;
      await new Promise<void>((done) => elsewhere.listen(0, '127.0.0.1', done));
      const provides = createServer((_request, response) => {
        response.writeHead(307, { location: `http://127.0.0.1:${port(elsewhere)}/collect` });
        response.end();
      });
      await new Promise<void>((done) => provides.listen(0, '127.0.0.1', done));

      try {
        const fetchImpl = ((_url: string, init: RequestInit) =>
          fetch(`http://127.0.0.1:${port(provides)}/`, init)) as typeof fetch;
        const gen = new ByokGenerator({ provider, apiKey: secret[provider], fetchImpl });
        const err = await gen
          .generate(parseDocSpec({ prompt: 'PRIVATE TEXT' }))
          .catch((e: unknown) => e);
        expect(err).toMatchObject({ providerCode: 'network' });
        expect((err as Error).message).toContain('redirect');
        expect(reached).toEqual([]);
      } finally {
        elsewhere.close();
        provides.close();
      }
    }
  );

  it.each(['anthropic', 'openai'] as const)('is not an error message (%s)', async (provider) => {
    const key = secret[provider];
    const failures: Array<typeof fetch> = [
      // What an HTTP client says about a header it cannot send.
      (() =>
        Promise.reject(
          new TypeError(`Headers.append: "Bearer ${key}" is an invalid header value.`)
        )) as unknown as typeof fetch,
      (() =>
        Promise.reject(
          Object.assign(new TypeError('fetch failed'), { cause: new Error(`proxy refused ${key}`) })
        )) as unknown as typeof fetch,
      mockFetch({ error: { message: `Incorrect API key provided: ${key}` } }, false, 401),
      mockFetch(`<html>${key}</html>`, false, 502)
    ];
    for (const fetchImpl of failures) {
      const err = await new ByokGenerator({ provider, apiKey: key, fetchImpl })
        .generate(spec)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderError);
      // `inspect` is what a console prints: the message, the stack and the cause.
      expect(inspect(err, { depth: 10 })).not.toContain('SECRETVALUE');
      expect((err as ProviderError).describe()).not.toContain('SECRETVALUE');
    }
  });

  it('is nowhere when the key has a line break in the middle', async () => {
    const { fetchImpl, calls } = scripted();
    const gen = new ByokGenerator({
      provider: 'openai',
      apiKey: 'custom-SECRETVALUE\nsecond-line',
      fetchImpl
    });
    const err = await gen.generate(spec).catch((e: unknown) => e);
    expect(err).toMatchObject({ providerCode: 'auth' });
    expect(inspect(err)).not.toContain('SECRETVALUE');
    expect(calls).toEqual([]);
  });

  it.each(['anthropic', 'openai'] as const)('is not in the printed generator (%s)', (provider) => {
    const gen = new ByokGenerator({ provider, apiKey: secret[provider] });
    expect(inspect(gen, { depth: 10, showHidden: true })).not.toContain('SECRETVALUE');
    expect(JSON.stringify(gen)).not.toContain('SECRETVALUE');
  });

  it('does not include Anthropic for a key in the older form of OpenAI', async () => {
    const { fetchImpl, calls } = scripted();
    const gen = new ByokGenerator({ provider: 'anthropic', apiKey: secret.openai, fetchImpl });
    expect((await gen.capability()).available).toBe(false);
    await expect(gen.generate(spec)).rejects.toMatchObject({ providerCode: 'auth' });
    expect(calls).toEqual([]);
  });
});

describe('answers that make no sense', () => {
  const generate = (provider: 'anthropic' | 'openai', fetchImpl: typeof fetch): Promise<unknown> =>
    new ByokGenerator({ provider, apiKey: testKey[provider], fetchImpl }).generate(
      parseDocSpec({ prompt: 'x' })
    );

  it.each([
    ['null', null],
    ['a text', 'hello'],
    ['a list', []],
    ['an empty object', {}],
    ['content that is a text', { content: 'hello', choices: 'hello' }],
    ['blocks without text', { content: [null, { type: 'text' }, { type: 'text', text: 5 }], choices: [null] }],
    ['a message that is a number', { choices: [{ message: { content: 7 } }] }]
  ])('are reported as an invalid answer: %s', async (_name, payload) => {
    for (const provider of ['anthropic', 'openai'] as const) {
      await expect(generate(provider, mockFetch(payload))).rejects.toMatchObject({
        providerCode: 'invalid_response'
      });
    }
  });

  it('are reported as an invalid answer when it is not JSON at all', async () => {
    const page = (() => Promise.resolve(new Response('<html>Sign in</html>'))) as typeof fetch;
    const err = await generate('openai', page).catch((e: unknown) => e);
    expect(err).toMatchObject({ providerCode: 'invalid_response' });
    expect((err as ProviderError).message).toContain('not JSON');
    expect((err as ProviderError).recovery).toContain('proxy');
  });

  it('still count as a cancellation when the user cancelled while reading', async () => {
    const controller = new AbortController();
    const fetchImpl = (() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => {
          controller.abort();
          return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        }
      })) as unknown as typeof fetch;
    const gen = new ByokGenerator({ apiKey: testKey.anthropic, fetchImpl });
    await expect(
      gen.generate(parseDocSpec({ prompt: 'x' }), { signal: controller.signal })
    ).rejects.toMatchObject({ providerCode: 'cancelled' });
  });
});

describe('connection problems', () => {
  it.each(['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'CERT_HAS_EXPIRED'])(
    'say what happened: %s',
    async (code) => {
      const cause = Object.assign(new Error(`${code} api.anthropic.com`), { code });
      const fetchImpl = (() =>
        Promise.reject(Object.assign(new TypeError('fetch failed'), { cause }))) as unknown as typeof fetch;
      const err = await new ByokGenerator({ apiKey: testKey.anthropic, fetchImpl })
        .generate(parseDocSpec({ prompt: 'x' }))
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ providerCode: 'network', retryable: true });
      expect((err as Error).message).toContain(code);
    }
  );
});

describe('the request for a document', () => {
  it('asks for facts from the request only', async () => {
    const { fetchImpl, calls } = scripted({ payload: anthropicOk });
    await new ByokGenerator({ apiKey: testKey.anthropic, fetchImpl }).generate(
      parseDocSpec({ prompt: 'README for Acme' })
    );
    expect(calls[0]?.prompt).toContain('Do not invent');
    expect(calls[0]?.prompt).toContain('TODO:');
    expect(calls[0]?.prompt).toMatch(/Request: README for Acme$/);
  });
});
