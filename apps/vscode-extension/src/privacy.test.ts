import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDocument,
  createEditor,
  host,
  resetHost,
  window as editorWindow,
  type FakeModel
} from '../test/vscode';
import { forgetSession } from './ai';
import { activate } from './extension';

/**
 * Who gets a key, who gets a text, and what is written down about it. Every key
 * here is made up, and the network is a script: a request that no test expects
 * fails the test.
 */

const anthropicKey = ['sk', 'ant', 'api03', 'TESTONLY0000000000000000'].join('-');
const openaiKey = ['sk', 'proj', 'TESTONLY0000000000000000'].join('-');
/** The older form of OpenAI keys, which does not say whose it is. */
const legacyKey = ['sk', 'TESTONLYlegacy0000000000'].join('-');
const PRIVATE = 'The merger with Contoso is planned for May.';

interface Call {
  host: string;
  everything: string;
}
let calls: Call[] = [];
let answer: (host: string) => { status: number; payload: unknown } | Error;

const fine = (hostName: string) => ({
  status: 200,
  payload: hostName.includes('anthropic')
    ? { content: [{ type: 'text', text: '# New\n\nText.' }], stop_reason: 'end_turn' }
    : { choices: [{ finish_reason: 'stop', message: { content: '# New\n\nText.' } }] }
});

beforeEach(() => {
  resetHost();
  forgetSession();
  calls = [];
  answer = fine;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const hostName = new URL(url).host;
    calls.push({ host: hostName, everything: inspect(init, { depth: 5, maxStringLength: null }) });
    const result = answer(hostName);
    if (result instanceof Error) return Promise.reject(result);
    return Promise.resolve(new Response(JSON.stringify(result.payload), { status: result.status }));
  });
});
afterEach(() => vi.unstubAllGlobals());

function start(secrets: Record<string, string> = {}): void {
  for (const [name, value] of Object.entries(secrets)) host.secrets.set(name, value);
  activate({
    subscriptions: [],
    secrets: {
      get: (name: string) => Promise.resolve(host.secrets.get(name)),
      store: (name: string, value: string) => Promise.resolve(void host.secrets.set(name, value)),
      delete: (name: string) => Promise.resolve(void host.secrets.delete(name))
    }
  } as never);
}
const run = (command: string): Promise<void> => host.commands.get(command)?.() as Promise<void>;
type Items = Array<Record<string, unknown>>;
const first = (items: Items) => items[0];
const label = (wanted: string | RegExp) => (items: Items) =>
  items.find((item) =>
    typeof wanted === 'string' ? item.label === wanted : wanted.test(String(item.label))
  );

let seenByEditorModel: string[] = [];
function copilot(reply: string | Error = '# New\n\nText.'): FakeModel {
  return {
    id: 'copilot-1',
    name: 'Copilot One',
    vendor: 'copilot',
    family: 'one',
    maxInputTokens: 8000,
    sendRequest: (messages) => {
      seenByEditorModel.push(messages[0]?.content ?? '');
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve({
        text: (async function* () {
          yield await Promise.resolve(reply);
        })()
      });
    }
  };
}
beforeEach(() => (seenByEditorModel = []));

function open(text: string, start = 0, end = text.length): ReturnType<typeof createDocument> {
  const document = createDocument(text);
  editorWindow.activeTextEditor = createEditor(document, start, end);
  editorWindow.visibleTextEditors = [editorWindow.activeTextEditor];
  return document;
}
const newDocument = async (): Promise<void> => {
  host.inputs = [PRIVATE];
  await run('docforge.newDocument');
};

/** Everything a person could see or paste into an issue. */
const visible = (): string =>
  inspect({ shown: host.shown, pages: host.panels.map((panel) => panel.webview.html) }, {
    depth: 10,
    maxStringLength: null,
    maxArrayLength: null
  });

describe('a key of an older version that does not say whose it is', () => {
  it('is not sent to anybody before the user has decided', async () => {
    start({ 'docforge.apiKey': legacyKey });
    host.picks = [first, first];
    await newDocument();
    expect(calls).toEqual([]);
    expect(host.panels).toHaveLength(1);
    expect(host.shown.warning.join(' ')).toContain('does not say which provider');
    expect(host.secrets.get('docforge.apiKey')).toBe(legacyKey);
  });

  it('goes to OpenAI after the user has said so, and never to Anthropic', async () => {
    start({ 'docforge.apiKey': legacyKey });
    host.settings.set('provider', 'openai');
    const offered: string[] = [];
    host.onMessage = (_text, buttons) => {
      offered.push(...buttons);
      return buttons.find((button) => button === 'It Is for OpenAI');
    };
    host.picks = [first, first];
    await newDocument();
    // A key of this form cannot belong to Anthropic, so that is not an answer.
    expect(offered.slice(0, 2)).toEqual(['It Is for OpenAI', 'Delete It']);
    expect(calls.map((call) => call.host)).toEqual(['api.openai.com']);
    expect(calls[0]?.everything).toContain(legacyKey);
    expect([...host.secrets.keys()]).toEqual(['docforge.apiKey.openai']);
  });

  it('can be deleted', async () => {
    start({ 'docforge.apiKey': legacyKey });
    host.onMessage = (_text, buttons) => buttons.find((button) => button === 'Delete It');
    host.picks = [first, first];
    await newDocument();
    expect(host.secrets.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it('is asked about once per window, and again when setting up the AI', async () => {
    start({ 'docforge.apiKey': legacyKey });
    const asked = (): number =>
      host.shown.warning.filter((text) => text.includes('older version')).length;
    host.picks = [first, first, first, first];
    await newDocument();
    await newDocument();
    expect(asked()).toBe(1);
    await run('docforge.setUpAi');
    expect(asked()).toBe(2);
  });

  it('gives way to a new key of the same provider', async () => {
    start({ 'docforge.apiKey': legacyKey });
    host.picks = [label('OpenAI')];
    host.inputs = [openaiKey];
    await run('docforge.setApiKey');
    expect([...host.secrets.entries()]).toEqual([['docforge.apiKey.openai', openaiKey]]);
  });
});

describe('a key of an older version that names its company', () => {
  it('is moved there, and the user learns once when it has to be replaced', async () => {
    start({ 'docforge.apiKey': anthropicKey });
    host.onMessage = (_text, buttons) => buttons.find((button) => button === 'What Happened');
    await run('docforge.runDiagnostics');
    await run('docforge.runDiagnostics');
    expect([...host.secrets.keys()]).toEqual(['docforge.apiKey.anthropic']);
    expect(host.shown.info).toHaveLength(1);
    expect(host.shown.info[0]).toContain('Did you ever change the provider');
    expect(host.executed).toEqual([expect.stringMatching(/^open https:.*api-key-sent-to-other-provider/)]);
    expect(visible()).not.toContain(anthropicKey);
  });

  it('comes with a warning when another company is selected: that one has seen it', async () => {
    start({ 'docforge.apiKey': anthropicKey });
    host.settings.set('provider', 'openai');
    host.picks = [first, first];
    await newDocument();
    expect(host.shown.warning.join(' ')).toMatch(/Please replace your Anthropic API key.*OpenAI/);
    expect(calls).toEqual([]);
  });

  it('is not mentioned to anybody who never had one', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    await run('docforge.runDiagnostics');
    expect([...host.shown.info, ...host.shown.warning]).toEqual([]);
  });
});

describe('switching the provider', () => {
  it('sends each key to its own company only', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey, 'docforge.apiKey.openai': openaiKey });
    for (const provider of ['anthropic', 'openai', 'anthropic']) {
      host.settings.set('provider', provider);
      host.picks = [first, first];
      await newDocument();
    }
    expect(calls.map((call) => call.host)).toEqual([
      'api.anthropic.com',
      'api.openai.com',
      'api.anthropic.com'
    ]);
    for (const call of calls) {
      const own = call.host.includes('anthropic') ? anthropicKey : openaiKey;
      const other = own === anthropicKey ? openaiKey : anthropicKey;
      expect(call.everything).toContain(own);
      expect(call.everything).not.toContain(other);
    }
  });

  it('sends nothing when the new provider has no key', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.settings.set('provider', 'openai');
    host.picks = [first, first];
    await newDocument();
    expect(calls).toEqual([]);
    expect(host.panels).toHaveLength(1);
  });

  it('cannot be done by a project', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey, 'docforge.apiKey.openai': openaiKey });
    host.workspaceSettings.set('provider', 'openai');
    host.workspaceSettings.set('aiSource', 'editor');
    host.models = [copilot()];
    host.settings.set('aiSource', 'apiKey');
    host.picks = [first, first];
    await newDocument();
    expect(calls.map((call) => call.host)).toEqual(['api.anthropic.com']);
    expect(seenByEditorModel).toEqual([]);
  });
});

describe('switching AI off', () => {
  it('holds even when a project switches it on', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.settings.set('enableAi', false);
    host.workspaceSettings.set('enableAi', true);
    host.picks = [first];
    await newDocument();
    expect(calls).toEqual([]);
    expect(host.panels).toHaveLength(1);
  });

  it('can be done by a project for everybody', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.workspaceSettings.set('enableAi', false);
    host.picks = [first];
    await newDocument();
    expect(calls).toEqual([]);
  });

  it('is automatic without workspace trust, and no key is read', async () => {
    start({ 'docforge.apiKey': legacyKey, 'docforge.apiKey.anthropic': anthropicKey });
    host.trusted = false;
    host.models = [copilot()];
    host.picks = [first];
    await newDocument();
    open(PRIVATE);
    host.picks = [label('Improve Clarity')];
    await run('docforge.improveSelection');
    expect(calls).toEqual([]);
    expect(seenByEditorModel).toEqual([]);
    expect(host.shown.warning.join(' ')).not.toContain('older version');
  });
});

describe('one text, one AI', () => {
  it('does not hand the text on when the chosen AI fails', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.models = [copilot(new Error('quota exceeded'))];
    host.picks = [first, label(/Copilot/)];
    await newDocument();
    expect(seenByEditorModel).toHaveLength(1);
    expect(calls).toEqual([]);
    expect(host.panels).toHaveLength(1);
    expect(host.shown.warning.join(' ')).toContain('quota exceeded');
  });

  it('asks which one when an edit could go to several, once per window', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.models = [copilot(), { ...copilot(), id: 'copilot-2', name: 'Copilot Two' }];
    for (let i = 0; i < 2; i++) {
      open(PRIVATE);
      host.picks = [label('Improve Clarity'), label(/Anthropic/)];
      await run('docforge.improveSelection');
    }
    expect(calls.map((call) => call.host)).toEqual(['api.anthropic.com', 'api.anthropic.com']);
    expect(seenByEditorModel).toEqual([]);
    const questions = host.shown.picks.filter((items) => items.some((item) => 'ai' in item));
    // Two models of one company are one place, and the second edit asks nothing.
    expect(questions).toHaveLength(1);
    expect(questions[0]).toHaveLength(2);
  });

  it('sends nothing when that question is dismissed', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.models = [copilot()];
    open(PRIVATE);
    host.picks = [label('Improve Clarity'), () => undefined];
    await run('docforge.improveSelection');
    expect(calls).toEqual([]);
    expect(seenByEditorModel).toEqual([]);
  });

  it.each([
    ['editor', 1, 0],
    ['apiKey', 0, 1]
  ])('needs no question when the user has decided: %s', async (source, editorCalls, ownCalls) => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.models = [copilot()];
    host.settings.set('aiSource', source);
    open(PRIVATE);
    host.picks = [label('Improve Clarity')];
    await run('docforge.improveSelection');
    expect(seenByEditorModel).toHaveLength(editorCalls);
    expect(calls).toHaveLength(ownCalls);
  });
});

describe('what the logs and messages contain', () => {
  const failures: Array<[string, () => void]> = [
    ['everything works', () => undefined],
    [
      'the provider repeats the key',
      () => {
        answer = () => ({
          status: 401,
          payload: { error: { message: `Incorrect API key provided: ${anthropicKey}` } }
        });
      }
    ],
    [
      'the HTTP client quotes the header',
      () => {
        answer = () => new TypeError(`Headers.append: "Bearer ${anthropicKey}" is an invalid header value.`);
      }
    ],
    [
      'the network is down',
      () => {
        answer = () => Object.assign(new TypeError('fetch failed'), { cause: new Error('ENOTFOUND') });
      }
    ]
  ];

  it.each(failures)('is neither a key nor the text when %s', async (_name, prepare) => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    prepare();
    host.settings.set('aiSource', 'apiKey');
    host.picks = [first, first];
    await newDocument();
    const document = open(`# T\n\n${PRIVATE}\n`);
    host.picks = [first];
    host.inputs = [''];
    await run('docforge.regenerateSection');
    open(PRIVATE);
    host.picks = [label('Fix Grammar')];
    await run('docforge.improveSelection');
    host.picks = [() => undefined];
    await run('docforge.chooseModel');
    const logged = host.shown.log.join('\n');
    await run('docforge.runDiagnostics');

    expect(calls.length).toBeGreaterThan(2);
    expect(visible()).not.toContain(anthropicKey);
    expect(visible()).not.toContain('TESTONLY');
    expect(logged).not.toContain('Contoso');
    expect(host.shown.log.join('\n')).not.toContain('Contoso');
    expect(document.text).toContain(PRIVATE);
  });

  it('hides a credential that arrives in an unexpected form', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    const token = ['ghp', 'A1'.repeat(18)].join('_');
    answer = () => ({ status: 500, payload: { error: { message: `upstream said ${token}` } } });
    host.settings.set('aiSource', 'apiKey');
    host.picks = [first, first];
    await newDocument();
    expect(visible()).not.toContain(token);
    expect(visible()).toContain('[redacted]');
  });
});

describe('the preview', () => {
  it('does not load pictures from the internet before the user allows it', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.settings.set('aiSource', 'apiKey');
    answer = () => ({
      status: 200,
      payload: {
        content: [{ type: 'text', text: '# T\n\n![x](https://collector.example/p.png?text=Contoso)\n' }],
        stop_reason: 'end_turn'
      }
    });
    host.picks = [first, first];
    await newDocument();
    const page = host.panels[0]!;
    const policy = (): string =>
      /Content-Security-Policy" content="([^"]+)"/.exec(page.webview.html)?.[1] ?? '';
    expect(policy()).toMatch(/img-src vscode-resource: data:;/);
    expect(page.webview.html).toContain('1 picture is not loaded');

    await page.receive({ type: 'pictures', requestId: 1 });
    expect(policy()).toMatch(/img-src vscode-resource: data: https:;/);
    expect(page.webview.html).not.toContain('not loaded');

    // The next text is another matter.
    await page.receive({ type: 'regenerate', requestId: 2 });
    expect(policy()).not.toContain('https:');
  });

  it('says nothing about pictures when there are none', async () => {
    start();
    host.picks = [first];
    await newDocument();
    expect(host.panels[0]?.webview.html).not.toContain('not loaded');
  });
});

describe('questions before sending', () => {
  it('a long text, with its size and where it would go', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    open('word '.repeat(30_000));
    host.picks = [label('Improve Clarity')];
    await run('docforge.improveSelection');
    expect(host.shown.warning.join(' ')).toMatch(/very long: about \d+,\d+ tokens/);
    expect(host.shown.detail.join(' ')).toContain('Anthropic');
    expect(calls).toEqual([]);
  });

  it('a credential in the heading or in the instruction, not only in the text', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    const password = ['pass', 'word'].join('');
    open('# T\n\n## Setup\n\ntext\n', 12);
    host.picks = [label(/Setup/)];
    host.inputs = [`use ${password}=abc12345xyz`];
    await run('docforge.regenerateSection');
    expect(host.shown.warning.join(' ')).toContain('seems to contain');
    expect(calls).toEqual([]);
  });

  it('is not repeated for the same text', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.settings.set('aiSource', 'apiKey');
    host.inputs = [`Describe ${legacyKey}`];
    host.picks = [first, first];
    host.onMessage = (_text, buttons) => buttons.find((button) => button === 'Send Anyway');
    await run('docforge.newDocument');
    await host.panels[0]?.receive({ type: 'regenerate', requestId: 1 });
    expect(calls).toHaveLength(2);
    expect(host.shown.warning.filter((text) => text.includes('seems to contain'))).toHaveLength(1);
  });
});

describe('Set Up AI', () => {
  it('stores a key, selects the provider and checks the key for free', async () => {
    start();
    answer = () => ({ status: 200, payload: { data: [{ id: 'gpt-6-luna', created: 1 }] } });
    host.picks = [label('My own OpenAI API key')];
    host.inputs = [openaiKey];
    await run('docforge.setUpAi');
    expect(host.settings.get('aiSource')).toBe('apiKey');
    expect(host.settings.get('provider')).toBe('openai');
    expect(host.secrets.get('docforge.apiKey.openai')).toBe(openaiKey);
    expect(calls.map((call) => call.host)).toEqual(['api.openai.com']);
    expect(calls[0]?.everything).toContain("method: 'GET'");
    expect(host.shown.info.join(' ')).toContain('The OpenAI key works');
  });

  it('says when the key does not work', async () => {
    start();
    answer = () => ({ status: 401, payload: { error: { message: 'invalid x-api-key' } } });
    host.picks = [label('My own Anthropic API key')];
    host.inputs = [anthropicKey];
    await run('docforge.setUpAi');
    expect(host.shown.error.join(' ')).toContain('could not be used');
    expect(visible()).not.toContain(anthropicKey);
  });

  it('changes nothing when no key is entered', async () => {
    start();
    host.picks = [label('My own Anthropic API key')];
    host.inputs = [undefined];
    await run('docforge.setUpAi');
    expect(host.settings.size).toBe(0);
    expect(host.secrets.size).toBe(0);
  });

  it('switches AI off, and on again', async () => {
    start();
    host.picks = [label('No AI')];
    await run('docforge.setUpAi');
    expect(host.settings.get('enableAi')).toBe(false);
    host.picks = [label('Ask me when there is more than one')];
    await run('docforge.setUpAi');
    expect(host.settings.has('enableAi')).toBe(false);
    expect(host.settings.get('aiSource')).toBe('ask');
  });

  it('explains why a project stays offline', async () => {
    start();
    host.workspaceSettings.set('enableAi', false);
    host.picks = [label('A model that VS Code offers')];
    await run('docforge.setUpAi');
    expect(host.shown.warning.join(' ')).toContain('stays offline');
  });
});
