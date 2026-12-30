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
 * The commands, from activation to what the user sees. The editor is a stand-in
 * and the network is a script, so nothing here needs a key or a connection.
 */

// Assembled at runtime: no credential-shaped literal belongs in the source.
const anthropicKey = ['sk', 'ant', 'api03', 'TESTONLY0000000000000000'].join('-');
const openaiKey = ['sk', 'proj', 'TESTONLY0000000000000000'].join('-');

interface Call {
  url: string;
  headers: Record<string, string>;
  body: { model?: string; max_tokens?: number; messages?: Array<{ content: string }> };
}
let calls: Call[] = [];
type Answer = { status: number; payload: unknown };
let answers: Array<(init: RequestInit) => Answer | Promise<Answer>> = [];

const anthropicText = (text: string, extra: object = {}) => ({
  status: 200,
  payload: {
    content: [{ type: 'text', text }],
    usage: { input_tokens: 5, output_tokens: 7 },
    stop_reason: 'end_turn',
    ...extra
  }
});

beforeEach(() => {
  resetHost();
  forgetSession();
  calls = [];
  answers = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: init.body ? (JSON.parse(init.body as string) as Call['body']) : {}
    });
    const next = answers.shift();
    if (!next) throw new Error(`Unexpected request to ${url}`);
    const { status, payload } = await next(init);
    return {
      ok: status < 400,
      status,
      json: () => Promise.resolve(payload),
      text: () => Promise.resolve(JSON.stringify(payload))
    };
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
const label = (wanted: string | RegExp) => (items: Array<Record<string, unknown>>) =>
  items.find((item) =>
    typeof wanted === 'string' ? item.label === wanted : wanted.test(String(item.label))
  );
const first = (items: Array<Record<string, unknown>>) => items[0];

function editorModel(id: string, reply: string, seen: string[] = []): FakeModel {
  return {
    id,
    name: id,
    vendor: 'copilot',
    family: id,
    maxInputTokens: 8000,
    sendRequest: (messages) => {
      seen.push(messages[0]?.content ?? '');
      return Promise.resolve({
        text: (async function* () {
          yield await Promise.resolve(reply);
        })()
      });
    }
  };
}

describe('New Document', () => {
  it('works with no AI at all', async () => {
    start();
    host.inputs = ['README for a tool called Acme'];
    host.picks = [first, first];
    await run('docforge.newDocument');
    expect(host.panels[0]?.webview.html).toContain('Acme');
    expect(calls).toHaveLength(0);
  });

  it('offers the configured default format first, so that Enter picks it', async () => {
    start();
    host.settings.set('defaultFormat', 'html');
    host.inputs = ['Report'];
    host.picks = [() => undefined];
    await run('docforge.newDocument');
    expect(host.shown.picks[0]?.[0]?.value).toBe('html');
  });

  it('works with settings that somebody mistyped', async () => {
    start();
    host.settings.set('defaultFormat', 'pdf');
    host.settings.set('tone', 7);
    host.settings.set('length', 'LONG');
    host.inputs = ['Report on tests'];
    host.picks = [first];
    await run('docforge.newDocument');
    expect(host.panels).toHaveLength(1);
  });

  it('stops when the format question is dismissed', async () => {
    start();
    host.inputs = ['Report'];
    host.picks = [() => undefined];
    await run('docforge.newDocument');
    expect(host.panels).toHaveLength(0);
  });

  it('does not offer AI generators that enableAi=false would ignore', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.settings.set('enableAi', false);
    host.inputs = ['Report on tests'];
    host.picks = [first];
    await run('docforge.newDocument');
    expect(host.shown.picks).toHaveLength(1);
    expect(host.panels).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });

  it('lists every model of the editor and uses the chosen one', async () => {
    start();
    host.models = [editorModel('small', '# Small\n\ntext'), editorModel('large', '# Large\n\ntext')];
    host.inputs = ['Report'];
    host.picks = [first, label(/^large/)];
    await run('docforge.newDocument');
    expect(host.panels[0]?.webview.html).toContain('Large');
  });

  it('sends a current model id when none is configured', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.inputs = ['Report'];
    host.picks = [first, first];
    answers = [() => anthropicText('# Report\n\nBody.')];
    await run('docforge.newDocument');
    expect(calls[0]?.body.model).toBe('claude-sonnet-5-6');
  });

  it('never sends an Anthropic model id to OpenAI', async () => {
    start({ 'docforge.apiKey.openai': openaiKey });
    host.settings.set('provider', 'openai');
    host.inputs = ['Report'];
    host.picks = [first, first];
    answers = [
      () => ({
        status: 200,
        payload: { choices: [{ finish_reason: 'stop', message: { content: '# Report\n\nBody.' } }] }
      })
    ];
    await run('docforge.newDocument');
    expect(calls[0]?.url).toContain('api.openai.com');
    expect(calls[0]?.body.model).toBe('gpt-6-luna');
  });

  it('shows in the preview that a document was cut off', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.inputs = ['Report'];
    host.picks = [first, first];
    answers = [() => anthropicText('# Report\n\nHalf a', { stop_reason: 'max_tokens' })];
    await run('docforge.newDocument');
    expect(host.panels[0]?.webview.html).toContain('cut off');
  });

  it('offers Choose Model when the configured model is gone, and still gives a document', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.settings.set('model', 'claude-3-5-sonnet-latest');
    host.inputs = ['Report'];
    host.picks = [first, first];
    answers = [
      () => ({
        status: 404,
        payload: { error: { type: 'not_found_error', message: 'model: claude-3-5-sonnet-latest' } }
      })
    ];
    host.onMessage = (_text, buttons) => buttons.find((b) => b === 'Choose Model');
    await run('docforge.newDocument');
    expect(host.panels).toHaveLength(1);
    expect(host.executed).toEqual(['docforge.chooseModel']);
    expect(host.shown.warning.join(' ')).toContain('claude-3-5-sonnet-latest');
  });

  it('asks before a prompt with a credential leaves the machine', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    host.inputs = [`Describe the login with ${anthropicKey}`];
    host.picks = [first, first];
    await run('docforge.newDocument');
    expect(host.shown.warning.join(' ')).toContain('API key');
    expect(host.shown.warning.join(' ')).not.toContain(anthropicKey);
    expect(calls).toHaveLength(0);
    expect(host.panels).toHaveLength(0);
  });
});

describe('the preview', () => {
  async function openPreview(): Promise<void> {
    host.inputs = ['Report on tests'];
    host.picks = [first, first];
    await run('docforge.newDocument');
  }

  it('inserts at the cursor of the editor the command started from', async () => {
    start();
    const document = createDocument('before after');
    editorWindow.activeTextEditor = createEditor(document, 7);
    editorWindow.visibleTextEditors = [editorWindow.activeTextEditor];
    await openPreview();
    // The webview has the focus now, so there is no active text editor.
    expect(editorWindow.activeTextEditor).toBeUndefined();
    await host.panels[0]?.receive({ type: 'insert', requestId: 1 });
    expect(document.text).toMatch(/^before # [\s\S]+after$/);
    expect(host.opened).toHaveLength(0);
  });

  it('follows the user to another editor', async () => {
    start();
    const one = createEditor(createDocument('one'));
    const two = createEditor(createDocument('two'));
    editorWindow.activeTextEditor = one;
    editorWindow.visibleTextEditors = [one, two];
    await openPreview();
    await host.activeEditorChanged.fire(two);
    await host.activeEditorChanged.fire(undefined);
    await host.panels[0]?.receive({ type: 'insert', requestId: 1 });
    expect(one.document.text).toBe('one');
    expect(two.document.text).toContain('# ');
  });

  it('opens a new file when there was no editor', async () => {
    start();
    await openPreview();
    await host.panels[0]?.receive({ type: 'insert', requestId: 1 });
    expect(host.opened).toHaveLength(1);
  });

  it('says so when the file cannot be edited', async () => {
    start();
    const document = { ...createDocument('locked'), readOnly: true };
    editorWindow.activeTextEditor = createEditor(document);
    editorWindow.visibleTextEditors = [editorWindow.activeTextEditor];
    await openPreview();
    await host.panels[0]?.receive({ type: 'insert', requestId: 1 });
    expect(host.shown.error.join(' ')).toContain('read-only');
  });

  it('respects enableAi=false for Regenerate as well', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    answers = [() => anthropicText('# First\n\nBody.')];
    await openPreview();
    expect(calls).toHaveLength(1);
    host.settings.set('enableAi', false);
    await host.panels[0]?.receive({ type: 'regenerate', requestId: 2 });
    expect(calls).toHaveLength(1);
  });

  it('aborts the running request when Cancel is pressed in the preview', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    answers = [() => anthropicText('# First\n\nBody.')];
    await openPreview();

    let aborted = false;
    answers = [
      (init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        })
    ];
    const pending = host.panels[0]?.receive({ type: 'regenerate', requestId: 2 });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await host.panels[0]?.receive({ type: 'cancel', requestId: 3 });
    await pending;
    expect(aborted).toBe(true);
    expect(host.panels[0]?.webview.html).toContain('First');
  });
});

describe('API keys', () => {
  it('keeps one key per provider', async () => {
    start();
    host.picks = [label('Anthropic'), label('OpenAI')];
    host.inputs = [anthropicKey, openaiKey];
    await run('docforge.setApiKey');
    await run('docforge.setApiKey');
    expect(host.secrets.get('docforge.apiKey.anthropic')).toBe(anthropicKey);
    expect(host.secrets.get('docforge.apiKey.openai')).toBe(openaiKey);
  });

  it('refuses a key that belongs to the other provider', async () => {
    start();
    host.picks = [label('OpenAI')];
    host.inputs = [anthropicKey];
    await run('docforge.setApiKey');
    expect(host.secrets.size).toBe(0);
  });

  it('moves the key of an older version to its own provider', async () => {
    start({ 'docforge.apiKey': anthropicKey });
    host.inputs = ['Report'];
    host.picks = [first, first];
    answers = [() => anthropicText('# Report\n\nBody.')];
    await run('docforge.newDocument');
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${anthropicKey}`);
    expect(host.secrets.get('docforge.apiKey.anthropic')).toBe(anthropicKey);
    expect(host.secrets.has('docforge.apiKey')).toBe(false);
  });

  it('does not send the old shared key to the other provider', async () => {
    start({ 'docforge.apiKey': anthropicKey });
    host.settings.set('provider', 'openai');
    host.inputs = ['Report'];
    host.picks = [first, first];
    await run('docforge.newDocument');
    expect(calls).toHaveLength(0);
    expect(host.panels).toHaveLength(1);
  });

  it('clears every key, the old one included', async () => {
    start({
      'docforge.apiKey': 'old',
      'docforge.apiKey.anthropic': anthropicKey,
      'docforge.apiKey.openai': openaiKey
    });
    host.picks = [first];
    await run('docforge.clearApiKey');
    expect(host.secrets.size).toBe(0);
  });

  it('clears one key and leaves the other', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey, 'docforge.apiKey.openai': openaiKey });
    host.picks = [(items) => (items as unknown as string[]).find((item) => item === 'OpenAI')];
    await run('docforge.clearApiKey');
    expect([...host.secrets.keys()]).toEqual(['docforge.apiKey.anthropic']);
  });

  it('never prints a key in the diagnostics', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    await run('docforge.runDiagnostics');
    const text = host.shown.log.join('\n');
    expect(text).toContain('Anthropic key stored: yes');
    expect(text).toContain('OpenAI key stored: no');
    expect(text).not.toContain(anthropicKey);
  });
});

describe('Choose Model', () => {
  const list = {
    status: 200,
    payload: {
      data: [
        { id: 'claude-new-1', display_name: 'Claude New', lifecycle: 'active', created_at: '2026-12-21T00:00:00Z' },
        {
          id: 'claude-old-1',
          display_name: 'Claude Old',
          lifecycle: 'deprecated',
          created_at: '2025-01-01T00:00:00Z',
          retires_at: '2027-02-01T00:00:00Z'
        },
        { id: 'claude-gone-1', lifecycle: 'retired', created_at: '2024-01-01T00:00:00Z' }
      ]
    }
  };

  it('lists what the key can use, with the end date of old models', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    answers = [() => list];
    host.picks = [label('claude-new-1')];
    await run('docforge.chooseModel');
    const items = host.shown.picks[0] ?? [];
    expect(items.map((i) => i.label)).toEqual([
      'Automatic',
      'claude-new-1',
      'claude-old-1',
      'Type a model id…'
    ]);
    expect(String(items[2]?.description)).toContain('2027-02-01');
    expect(host.settings.get('model')).toBe('claude-new-1');
  });

  it('goes back to automatic', async () => {
    start();
    host.settings.set('model', 'claude-3-5-sonnet-latest');
    host.picks = [label('Automatic')];
    await run('docforge.chooseModel');
    expect(host.settings.has('model')).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('still lets the user type an id when the list cannot be loaded', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    answers = [() => ({ status: 500, payload: { error: { message: 'down' } } })];
    host.picks = [label('Type a model id…')];
    host.inputs = ['claude-custom-9'];
    await run('docforge.chooseModel');
    expect(host.settings.get('model')).toBe('claude-custom-9');
  });

  it('changes a value the workspace defines where it is defined', async () => {
    start();
    host.workspaceSettings.set('model', 'claude-3-5-sonnet-latest');
    host.picks = [label('Type a model id…')];
    host.inputs = ['claude-sonnet-5-6'];
    await run('docforge.chooseModel');
    expect(host.workspaceSettings.get('model')).toBe('claude-sonnet-5-6');
    expect(host.settings.has('model')).toBe(false);
  });
});

describe('Improve Selected Text', () => {
  function select(text: string): ReturnType<typeof createDocument> {
    const document = createDocument(text);
    editorWindow.activeTextEditor = createEditor(document, 0, text.length);
    editorWindow.visibleTextEditors = [editorWindow.activeTextEditor];
    return document;
  }

  it('never writes the instruction into the document when no AI is available', async () => {
    start();
    const document = select('This are a sentence.');
    host.picks = [label('Fix Grammar')];
    host.onMessage = (_text, buttons) => buttons.find((b) => b === 'Apply');
    await run('docforge.improveSelection');
    expect(document.text).toBe('This are a sentence.');
    expect(host.shown.error.join(' ')).toContain('Set Up AI');
  });

  it('sends the instruction as it is, without asking for a new document', async () => {
    start();
    const seen: string[] = [];
    host.models = [editorModel('m', 'This is a sentence.', seen)];
    const document = select('This are a sentence.');
    host.picks = [label('Fix Grammar')];
    host.onMessage = (_text, buttons) => buttons.find((b) => b === 'Apply');
    await run('docforge.improveSelection');
    expect(document.text).toBe('This is a sentence.');
    expect(seen[0]).toMatch(/^Correct only grammar/);
    expect(seen[0]).not.toContain('Produce a Markdown document');
  });

  it('keeps the text when the answer was cut off', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    const document = select('One long paragraph that stays.');
    answers = [() => anthropicText('One long', { stop_reason: 'max_tokens' })];
    host.picks = [label('Make Concise')];
    host.onMessage = (_text, buttons) => buttons.find((b) => b === 'Apply');
    await run('docforge.improveSelection');
    expect(document.text).toBe('One long paragraph that stays.');
    expect(host.shown.error.join(' ')).toContain('cut off');
  });

  it('asks before a selection with a password is sent', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    select(`db: postgres://app:${'pa55word'}@db.internal/main`);
    host.picks = [label('Improve Clarity')];
    await run('docforge.improveSelection');
    expect(host.shown.warning.join(' ')).toContain('password in a connection string');
    expect(calls).toHaveLength(0);
  });

  it('does not ask for an offline transform, because nothing is sent', async () => {
    start({ 'docforge.apiKey.anthropic': anthropicKey });
    const document = select(`First. ${'password'}=abc12345xyz.`);
    host.picks = [label('Convert to Bullet Points')];
    host.onMessage = (_text, buttons) => buttons.find((b) => b === 'Apply');
    await run('docforge.improveSelection');
    expect(host.shown.warning).toHaveLength(0);
    expect(document.text).toMatch(/^- First\./);
  });
});

describe('Regenerate Section', () => {
  const doc =
    '# Guide\n\nLead.\n\n## Setup\n\nOld text with `npm ci`.\n\n```sh\nnpm ci\n```\n\n### By hand\n\nKeep me.\n\n## Next\n\nEnd.\n';

  function place(text: string, cursorAt: string): ReturnType<typeof createDocument> {
    const document = createDocument(text);
    editorWindow.activeTextEditor = createEditor(document, text.indexOf(cursorAt));
    editorWindow.visibleTextEditors = [editorWindow.activeTextEditor];
    return document;
  }
  const press = (wanted: string) => (_text: string, buttons: string[]) =>
    buttons.find((button) => button === wanted);

  it('offers the section at the cursor first, and leaves everything else as it is', async () => {
    start();
    host.models = [editorModel('m', 'New text.\n\n```sh\nnpm ci\n```')];
    const document = place(doc, 'npm ci');
    host.picks = [first, first];
    host.inputs = [''];
    host.onMessage = press('Apply');
    await run('docforge.regenerateSection');
    expect(document.text).toBe(doc.replace('Old text with `npm ci`.', 'New text.'));
  });

  it('asks before it touches subsections', async () => {
    start();
    host.models = [editorModel('m', 'All new.')];
    const document = place(doc, 'npm ci');
    host.picks = [first, label(/with 1 subsection/)];
    host.inputs = [''];
    host.onMessage = press('Apply');
    await run('docforge.regenerateSection');
    expect(document.text).toBe('# Guide\n\nLead.\n\n## Setup\n\nAll new.\n\n## Next\n\nEnd.\n');
  });

  it('says what the new text lost before anything is written', async () => {
    start();
    host.models = [editorModel('m', 'Shorter.')];
    const document = place(doc, 'npm ci');
    host.picks = [first, first];
    host.inputs = ['shorter'];
    await run('docforge.regenerateSection');
    expect(host.shown.detail.join(' ')).toContain('no longer has: 1 code block');
    expect(document.text).toBe(doc);
  });

  it('works in files from Windows', async () => {
    start();
    host.models = [editorModel('m', 'One.\n\nTwo.')];
    const document = place(doc.replace(/\n/g, '\r\n'), 'Lead.');
    host.picks = [label(/Next/)];
    host.inputs = [''];
    host.onMessage = press('Apply');
    await run('docforge.regenerateSection');
    expect(document.text).toBe(doc.replace('End.', 'One.\n\nTwo.').replace(/\n/g, '\r\n'));
  });

  it('shows the whole change in the comparison of the editor', async () => {
    start();
    host.models = [editorModel('m', 'New end.')];
    const document = place(doc, 'End.');
    host.picks = [first];
    host.inputs = [''];
    const asked: string[] = [];
    host.onMessage = (text, buttons) => {
      asked.push(text);
      return buttons.find((button) => button === (asked.length === 1 ? 'Show Full Change' : 'Apply'));
    };
    await run('docforge.regenerateSection');
    expect(host.compared).toEqual({ before: doc, after: doc.replace('End.', 'New end.') });
    expect(document.text).toBe(doc.replace('End.', 'New end.'));
  });

  it('writes nothing when the document changed in the meantime', async () => {
    start();
    host.models = [editorModel('m', 'New end.')];
    const document = place(doc, 'End.');
    host.picks = [first];
    host.inputs = [''];
    host.onMessage = (_text, buttons) => {
      const apply = buttons.find((button) => button === 'Apply');
      if (apply) document.text += 'typed while the question was open';
      return apply;
    };
    await run('docforge.regenerateSection');
    expect(document.text).toBe(`${doc}typed while the question was open`);
    expect(host.shown.warning.join(' ')).toContain('changed in the meantime');
  });

  it('says so when the file is read-only', async () => {
    start();
    host.models = [editorModel('m', 'New end.')];
    const document = place(doc, 'End.');
    document.readOnly = true;
    host.picks = [first];
    host.inputs = [''];
    host.onMessage = press('Apply');
    await run('docforge.regenerateSection');
    expect(document.text).toBe(doc);
    expect(host.shown.error.join(' ')).toContain('read-only');
  });

  it.each([
    ['an empty file', ''],
    ['a file without headings', 'Just text.\n']
  ])('explains itself in %s', async (_name, text) => {
    start();
    const document = createDocument(text);
    editorWindow.activeTextEditor = createEditor(document, 0);
    await run('docforge.regenerateSection');
    expect(host.shown.warning.join(' ')).toContain('no headings found');
  });

  it('keeps a marked part and does not send it', async () => {
    start();
    const seen: string[] = [];
    const kept = '<!-- docforge:keep -->\nport 5432\n<!-- /docforge:keep -->';
    host.models = [editorModel('m', 'New.\n\nDOCFORGE-KEEP-1', seen)];
    const document = place(`# T\n\n## A\n\nOld.\n\n${kept}\n`, 'Old.');
    host.picks = [first];
    host.inputs = [''];
    host.onMessage = press('Apply');
    await run('docforge.regenerateSection');
    expect(document.text).toBe(`# T\n\n## A\n\nNew.\n\n${kept}\n`);
    expect(seen[0]).not.toContain('5432');
  });
});

describe('saving', () => {
  const target = { scheme: 'file', path: '/work/report.md', fsPath: '/work/report.md' };
  async function openPreview(): Promise<void> {
    host.inputs = ['Report on tests'];
    host.picks = [first];
    await run('docforge.newDocument');
  }

  it('writes the file', async () => {
    start();
    await openPreview();
    host.saveTarget = target;
    await host.panels[0]?.receive({ type: 'save', requestId: 1 });
    expect(host.files.get(target.path)).toMatch(/^# /);
  });

  it('does not overwrite a file without a question', async () => {
    start();
    await openPreview();
    host.saveTarget = target;
    host.files.set(target.path, 'written by hand');
    await host.panels[0]?.receive({ type: 'save', requestId: 1 });
    expect(host.files.get(target.path)).toBe('written by hand');
    expect(host.shown.warning.join(' ')).toContain('already exists');
  });

  it('reports a full disk instead of failing silently', async () => {
    start();
    await openPreview();
    host.saveTarget = target;
    host.diskError = new Error('No space left on device.');
    await host.panels[0]?.receive({ type: 'save', requestId: 1 });
    expect(host.shown.error.join(' ')).toContain('No space left');
    expect(host.shown.error.join(' ')).toContain('still in the preview');
  });
});

describe('an empty window', () => {
  it('has a clear answer to every command', async () => {
    start();
    await run('docforge.improveSelection');
    await run('docforge.regenerateSection');
    editorWindow.activeTextEditor = createEditor(createDocument('text'), 0);
    await run('docforge.improveSelection');
    expect(host.shown.warning).toEqual([
      'DocForge: open a file and select some text first.',
      'DocForge: open a document first.',
      'DocForge: select some text to transform.'
    ]);
  });
});
