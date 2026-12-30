'use strict';
/**
 * Runs inside the extension host of a real editor, against the packaged extension
 * (see scripts/test-vscode.mjs). The unit tests replace the editor with a
 * stand-in; this suite is there for what a stand-in cannot prove - that the bundle
 * loads, and that commands, settings, secrets, documents and language models
 * behave the way DocForge expects.
 *
 * Two things are replaced: somebody who clicks, and the internet. No request ever
 * leaves the computer, and the keys below are made up.
 */
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const vscode = require('vscode');

// Assembled at runtime: no credential-shaped literal belongs in the source.
// scripts/test-vscode.mjs searches the logs of the editor for this word.
const MARK = 'HOSTTESTONLY';
const anthropicKey = ['sk', 'ant', 'api03', `${MARK}a${'0'.repeat(20)}`].join('-');
const openaiKey = ['sk', 'proj', `${MARK}b${'0'.repeat(20)}`].join('-');
const isMade = (text) => text.includes(MARK);

/* ---------- somebody who clicks ---------- */

/** What the "user" does next, in order. A function gets what the editor would show. */
const next = { input: [], pick: [], message: [] };
const shown = { messages: [], picks: [], log: [], panels: [], bar: [] };

const real = {};
function replace(name, value) {
  real[name] = vscode.window[name];
  vscode.window[name] = value;
}

replace('showInputBox', async (options) => {
  const answer = next.input.shift();
  return typeof answer === 'function' ? answer(options) : answer;
});
replace('showQuickPick', async (items, options) => {
  const list = await items;
  shown.picks.push({ items: list, options });
  const answer = next.pick.shift();
  if (typeof answer === 'function') return answer(list);
  return list.find((item) => (item.label ?? item) === answer);
});
for (const kind of ['showInformationMessage', 'showWarningMessage', 'showErrorMessage']) {
  replace(kind, async (message, ...rest) => {
    const options = typeof rest[0] === 'object' && !rest[0]?.title ? rest.shift() : {};
    shown.messages.push({ kind, message, detail: options.detail ?? '', buttons: rest });
    const answer = next.message.shift();
    if (answer !== undefined && !rest.includes(answer)) {
      throw new Error(`"${answer}" is not a button of: ${message} [${rest.join(', ')}]`);
    }
    return answer;
  });
}
replace('setStatusBarMessage', (text) => {
  shown.bar.push(text);
  return { dispose() {} };
});
replace('createOutputChannel', (...args) => {
  const channel = real.createOutputChannel.apply(vscode.window, args);
  return new Proxy(channel, {
    get(target, key) {
      if (key === 'appendLine') {
        return (line) => {
          shown.log.push(line);
          target.appendLine(line);
        };
      }
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
});
replace('createWebviewPanel', (...args) => {
  const panel = real.createWebviewPanel.apply(vscode.window, args);
  const seen = { panel, title: args[1], options: args[3], html: '', click: async () => {} };
  shown.panels.push(seen);
  const webview = new Proxy(panel.webview, {
    get(target, key) {
      if (key === 'onDidReceiveMessage') {
        return (listener, self, subscriptions) => {
          seen.click = (type) => listener({ type, requestId: 1 });
          return target.onDidReceiveMessage(listener, self, subscriptions);
        };
      }
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(target, key, value) {
      if (key === 'html') seen.html = value;
      target[key] = value;
      return true;
    }
  });
  return new Proxy(panel, {
    get(target, key) {
      if (key === 'webview') return webview;
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
});

/* ---------- the internet ---------- */

const network = { requests: [], answers: [] };
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : (input.url ?? input.href));
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  network.requests.push({
    host: url.host,
    path: url.pathname,
    headers,
    body: init.body ? JSON.parse(init.body) : undefined
  });
  const answer = network.answers.shift();
  if (!answer) throw new Error(`Nobody expected a request to ${url.host}${url.pathname}`);
  if (answer instanceof Error) throw answer;
  const [status, body] = answer;
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
};

const claudeSays = (text) => [
  200,
  {
    content: [{ type: 'text', text }],
    usage: { input_tokens: 5, output_tokens: 7 },
    stop_reason: 'end_turn'
  }
];

/** Every request with a key went to the company of that key. */
function assertKeysStayHome() {
  for (const { host, headers } of network.requests) {
    const text = JSON.stringify(headers);
    if (text.includes(anthropicKey)) assert.equal(host, 'api.anthropic.com');
    if (text.includes(openaiKey)) assert.equal(host, 'api.openai.com');
    assert.ok(['api.anthropic.com', 'api.openai.com'].includes(host), `unknown host ${host}`);
  }
}

/* ---------- helpers ---------- */

const GLOBAL = vscode.ConfigurationTarget.Global;
const config = () => vscode.workspace.getConfiguration('docforge');
const run = (name) => vscode.commands.executeCommand(`docforge.${name}`);
const extension = () => vscode.extensions.getExtension('AniketSoni.docforge-vscode');
const messages = () => shown.messages.map((each) => `${each.message} ${each.detail}`).join('\n');
const folder = () => vscode.workspace.workspaceFolders[0].uri.fsPath;

function fresh() {
  for (const list of [...Object.values(next), ...Object.values(shown)]) list.length = 0;
  network.requests.length = 0;
  network.answers.length = 0;
}

async function openFile(name, content) {
  const path = join(folder(), name);
  writeFileSync(path, content);
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path));
  return { path, document, editor: await vscode.window.showTextDocument(document) };
}

/* ---------- the tests ---------- */

const tests = [];
const test = (name, body) => tests.push({ name, body });
let startedIn = 0;

test('sleeps until it is used, then registers every command it declares', async () => {
  assert.ok(extension(), 'the extension is not installed');
  assert.equal(extension().isActive, false, 'something activated it without a command');
  const start = performance.now();
  await run('runDiagnostics');
  startedIn = performance.now() - start;
  assert.equal(extension().isActive, true);
  const known = new Set(await vscode.commands.getCommands(true));
  for (const { command } of extension().packageJSON.contributes.commands) {
    assert.ok(known.has(command), `${command} is not registered`);
  }
  const text = shown.log.join('\n');
  assert.match(text, new RegExp(`DocForge ${extension().packageJSON.version}, editor ${vscode.version}`));
  assert.match(text, /Anthropic key stored: no/);
  assert.match(text, /OpenAI key stored: no/);
});

test('a project cannot choose the company, but can switch AI off', async () => {
  // .vscode/settings.json of the test project asks for OpenAI and for "apiKey".
  assert.equal(config().get('provider'), 'anthropic');
  assert.equal(config().get('aiSource'), 'ask');
  assert.equal(config().get('enableAi'), true);
});

test('writes an outline offline, shows it and inserts it', async () => {
  await config().update('enableAi', false, GLOBAL);
  const { document } = await openFile('new.md', 'Before\n');
  next.input = ['README for a tool called Acme with features: fast, tiny'];
  next.pick = ['Markdown'];
  await run('newDocument');
  assert.equal(shown.panels.length, 1);
  const [panel] = shown.panels;
  assert.match(panel.html, /Content-Security-Policy/);
  assert.match(panel.html, /default-src 'none'/);
  assert.match(panel.html, /Acme/);
  await panel.click('insert');
  assert.match(document.getText(), /^# Acme/);
  assert.match(document.getText(), /\*\*TODO:\*\*/);
  assert.doesNotMatch(document.getText(), /npm install/, 'an invented fact');
  assert.equal(network.requests.length, 0);
  panel.panel.dispose();
  await config().update('enableAi', undefined, GLOBAL);
});

test('refuses a key of another company before it is stored', async () => {
  let complaint;
  next.pick = ['Anthropic'];
  next.input = [
    ({ validateInput, password }) => {
      assert.equal(password, true, 'the key is visible while it is typed');
      complaint = validateInput(openaiKey);
      return openaiKey;
    }
  ];
  await run('setApiKey');
  assert.match(complaint, /OpenAI/);
  await run('runDiagnostics');
  assert.match(shown.log.join('\n'), /Anthropic key stored: no/);
  assert.equal(network.requests.length, 0);
});

test('stores a key and checks it with its own company', async () => {
  next.pick = ['Anthropic'];
  next.input = [anthropicKey];
  next.message = ['Check Key'];
  network.answers = [[200, { data: [{ id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6' }] }]];
  await run('setApiKey');
  assert.equal(network.requests.length, 1);
  assert.equal(network.requests[0].host, 'api.anthropic.com');
  assert.equal(network.requests[0].path, '/v1/models');
  assert.equal(network.requests[0].headers.authorization, `Bearer ${anthropicKey}`);
  assert.match(messages(), /The Anthropic key works/);
  assertKeysStayHome();
});

test('another provider never gets the key that is already there', async () => {
  await config().update('provider', 'openai', GLOBAL);
  await config().update('aiSource', 'apiKey', GLOBAL);
  next.input = ['Report about testing'];
  next.pick = ['Markdown'];
  await run('newDocument');
  assert.equal(network.requests.length, 0, 'a request was sent without a key for OpenAI');
  assert.match(shown.panels[0].html, /outline/i);

  fresh();
  next.pick = ['OpenAI'];
  next.input = [openaiKey];
  await run('setApiKey');
  next.input = ['Report about testing'];
  next.pick = ['Markdown', (items) => items[0]];
  network.answers = [[200, { choices: [{ message: { content: '# Testing\n\nText.\n' }, finish_reason: 'stop' }], usage: {} }]];
  await run('newDocument');
  assert.equal(network.requests.length, 1);
  assert.equal(network.requests[0].host, 'api.openai.com');
  assert.equal(network.requests[0].headers.authorization, `Bearer ${openaiKey}`);
  assertKeysStayHome();

  await config().update('provider', undefined, GLOBAL);
});

test('rewrites one section and leaves every other byte alone', async () => {
  const before = [
    '# Handbook',
    '',
    'Intro by hand.',
    '',
    '## Install',
    '',
    'Old text.',
    '',
    '<!-- docforge:keep -->',
    '| checked | by hand |',
    '| --- | --- |',
    '<!-- /docforge:keep -->',
    '',
    '### Details',
    '',
    'Hand-written details.',
    '',
    '## Use',
    '',
    'Hand-written\tuse.',
    ''
  ].join('\r\n');
  const { path, document } = await openFile('handbook.md', before);
  next.pick = [
    (items) => items.find((item) => item.label.trim() === 'Install'),
    (items) => items[0]
  ];
  next.input = [''];
  next.message = ['Apply'];
  network.answers = [
    (() => {
      // The stand-in for the protected table has to come back at its place.
      return claudeSays('New text.\n\nDOCFORGE-KEEP-1');
    })()
  ];
  await run('regenerateSection');
  assert.equal(network.requests.length, 1);
  const sent = JSON.stringify(network.requests[0].body);
  assert.match(sent, /Old text/);
  assert.doesNotMatch(sent, /checked \| by hand/, 'the protected part was sent');
  assert.equal(await document.save(), true);
  assert.equal(readFileSync(path, 'utf8'), before.replace('Old text.', 'New text.'));
});

test('a failed request changes nothing and says what to do', async () => {
  const source = '# Notes\n\n## One\n\nMine.\n';
  const { document } = await openFile('notes.md', source);
  const failures = [
    ['wrong key', [401, { error: { message: `invalid key ${anthropicKey}` } }], /key/i],
    ['too many', [429, { error: { message: 'slow down' } }], /limit|later|wait/i],
    ['not JSON', [200, '<html>proxy</html>'], /answer|response|understand/i],
    ['no network', Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND') }), /network|connection|reach/i]
  ];
  for (const [name, answer, hint] of failures) {
    fresh();
    next.pick = [(items) => items.find((item) => item.label.trim() === 'One')];
    next.input = [''];
    // One answer for the request, and more of the same for retries.
    network.answers = Array.from({ length: 6 }, () => answer);
    await run('regenerateSection');
    assert.equal(document.getText(), source, name);
    assert.match(messages(), hint, name);
    assert.ok(!isMade(messages()), `${name}: a key is in the message`);
    assertKeysStayHome();
  }
});

test('off in the project wins over a stored key', async () => {
  await config().update('enableAi', false, vscode.ConfigurationTarget.Workspace);
  next.input = ['Report about testing'];
  next.pick = ['Markdown'];
  await run('newDocument');
  assert.equal(shown.panels.length, 1);
  assert.equal(network.requests.length, 0);
  await config().update('enableAi', undefined, vscode.ConfigurationTarget.Workspace);
});

test('uses the model of the editor, and only that one', async () => {
  const helper = vscode.extensions.getExtension('docforge-test.model-provider');
  if (!helper || !(await helper.activate()).available) return 'skipped: this editor has no API for model providers';
  await config().update('aiSource', 'editor', GLOBAL);
  const models = await vscode.lm.selectChatModels({ vendor: 'docforge-test' });
  assert.equal(models.length, 1);
  next.input = ['Report about testing'];
  next.pick = ['Markdown', (items) => items.find((item) => /Echo/.test(item.label))];
  await run('newDocument');
  assert.match(shown.panels[0].html, /written by the echo model/);
  assert.equal(helper.exports.requests.length, 1);
  assert.match(helper.exports.requests[0], /Report about testing/);
  assert.equal(network.requests.length, 0);
  await config().update('aiSource', undefined, GLOBAL);
  return undefined;
});

test('forgets the keys', async () => {
  next.pick = ['All keys'];
  await run('clearApiKey');
  await run('runDiagnostics');
  assert.match(shown.log.join('\n'), /Anthropic key stored: no/);
  assert.match(shown.log.join('\n'), /OpenAI key stored: no/);
});

/** Called by the editor. */
exports.run = async () => {
  let failed = 0;
  console.log(`DocForge ${extension()?.packageJSON.version} in ${vscode.env.appName} ${vscode.version}, ${process.platform} ${process.arch}`);
  for (const { name, body } of tests) {
    fresh();
    try {
      const note = await body();
      assert.ok(!isMade([...shown.log, messages(), ...shown.bar].join('\n')), 'a key is in the log or in a message');
      console.log(`  ok    ${name}${note ? ` (${note})` : ''}`);
    } catch (err) {
      failed += 1;
      console.log(`  FAIL  ${name}\n${err instanceof Error ? err.stack : String(err)}`);
      console.log(`        messages: ${messages()}`);
    }
  }
  console.log(`${tests.length - failed} of ${tests.length} passed. First command: ${startedIn.toFixed(0)} ms.`);
  if (failed > 0) throw new Error(`${failed} test(s) failed in the editor`);
};
