import * as vscode from 'vscode';
import {
  DocForgeError,
  chooseModel,
  parseDocSpec,
  providerLabel,
  type DocFormat,
  type DocSpec,
  type Generator
} from '@dfg/core';
import {
  NoGeneratorError,
  formatAttemptTrail,
  probeCapabilities,
  resolveAndGenerate,
  type GenerationAttempt,
  type GenerationOutcome
} from '@dfg/agent';
import { createTemplateGenerator } from '@dfg/generator-template';
import { ByokGenerator } from '@dfg/generator-byok';
import { setPricingOverrides, summarizeResult, type CostModel } from '@dfg/reporting';
import { LmApiGenerator, listEditorModels } from './generators/lmApi';
import { ExtensionGenerator } from './generators/extensionApi';
import { createNonce, renderWebviewHtml } from './webview';
import { parseInboundMessage, RequestTracker, type OutboundMessage } from './protocol';
import {
  describeFailure,
  describeFallback,
  formatDiagnostics,
  recoveryCommand
} from './errors';
import { defaultFileName, filtersFor, languageFor } from './naming';
import { editSelectionFlow, regenerateSectionFlow, type EditingDeps } from './editing';
import { clearKeys, PROVIDERS, readKey } from './keys';
import { chooseModelFlow, setApiKeyFlow } from './models';
import { confirmSending, hasAvailableAi } from './privacy';
import { aiAllowed, settings } from './settings';

interface FlowOptions {
  forceTemplate: boolean;
  preferredId: string | undefined;
}

let output: vscode.OutputChannel | undefined;
/** The most recent attempt trail, for `DocForge: Run Diagnostics`. */
let lastAttempts: GenerationAttempt[] = [];

function log(line: string): void {
  output?.appendLine(`[${new Date().toISOString()}] ${line}`);
}

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('DocForge');
  context.subscriptions.push(output);

  applyPricingOverrides();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('docforge.pricing')) applyPricingOverrides();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('docforge.newDocument', () => newDocumentFlow(context)),
    vscode.commands.registerCommand('docforge.setApiKey', () => setApiKeyFlow(context)),
    vscode.commands.registerCommand('docforge.clearApiKey', async () => {
      await clearKeys(context.secrets);
      void vscode.window.showInformationMessage('DocForge API keys cleared.');
    }),
    vscode.commands.registerCommand('docforge.chooseModel', () => chooseModelFlow(context, log)),
    vscode.commands.registerCommand('docforge.runDiagnostics', () => runDiagnostics(context)),
    vscode.commands.registerCommand('docforge.improveSelection', () =>
      editSelectionFlow(editingDeps(context))
    ),
    vscode.commands.registerCommand('docforge.regenerateSection', () =>
      regenerateSectionFlow(editingDeps(context))
    )
  );
}

/** The narrow surface the editing flows need from the extension host. */
function editingDeps(context: vscode.ExtensionContext): EditingDeps {
  return {
    buildGenerators: () => buildGenerators(context),
    log,
    showLogs: () => output?.show(true)
  };
}

export function deactivate(): void {
  output = undefined;
}

/** Let users correct stale built-in pricing without waiting for a release. */
function applyPricingOverrides(): void {
  const configured = vscode.workspace
    .getConfiguration('docforge')
    .get<Record<string, CostModel>>('pricing', {});
  setPricingOverrides(configured ?? {});
}

async function buildGenerators(context: vscode.ExtensionContext): Promise<Generator[]> {
  const generators: Generator[] = [new LmApiGenerator(), new ExtensionGenerator()];
  const provider = settings.provider();
  const key = await readKey(context.secrets, provider);
  if (key) {
    const model = settings.model();
    generators.push(
      new ByokGenerator({
        provider,
        apiKey: key,
        ...(model ? { model } : {}),
        timeoutMs: settings.requestTimeoutMs()
      })
    );
  }
  generators.push(createTemplateGenerator());
  return generators;
}

/**
 * Ask for the output format. The default comes first, so that Enter really
 * picks it; Escape cancels, as everywhere else in the editor.
 */
async function pickFormat(defaultFormat: DocFormat): Promise<DocFormat | undefined> {
  const items = [
    { label: 'Markdown', description: '.md', value: 'md' as DocFormat },
    { label: 'HTML', description: '.html (sanitized, themed)', value: 'html' as DocFormat }
  ].sort((a, b) => Number(b.value === defaultFormat) - Number(a.value === defaultFormat));
  const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Output format' });
  return pick?.value;
}

interface GeneratorPick extends FlowOptions {
  /** The generators to use, with the chosen editor model in place. */
  generators: Generator[];
}

async function pickGenerator(generators: Generator[]): Promise<GeneratorPick | undefined> {
  const caps = (await probeCapabilities(generators)).filter((c) => c.available);
  const editorModels = await listEditorModels();
  const items: Array<vscode.QuickPickItem & { value: string; modelId?: string }> = [
    { label: 'Auto', description: 'Use the best available generator', value: 'auto' },
    ...caps.flatMap((c) =>
      // The editor can offer many models. Name them all instead of only the
      // first, which is the one "Auto" would take anyway.
      c.id === 'lm-api' && editorModels.length > 1
        ? editorModels.map((model) => ({
            label: `${model.name || model.family} (VS Code)`,
            description: model.vendor,
            value: c.id,
            modelId: model.id
          }))
        : [{ label: c.label, description: c.detail, value: c.id }]
    )
  ];
  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: 'Generate with…',
    matchOnDescription: true
  });
  if (!pick) return undefined;

  const modelId = pick.modelId;
  return {
    forceTemplate: pick.value === 'template',
    preferredId: pick.value === 'auto' || pick.value === 'template' ? undefined : pick.value,
    generators: modelId
      ? generators.map((g) => (g.id === 'lm-api' ? new LmApiGenerator({ id: modelId }) : g))
      : generators
  };
}

async function newDocumentFlow(context: vscode.ExtensionContext): Promise<void> {
  const config = vscode.workspace.getConfiguration('docforge');
  // Remember the editor now: the preview takes the focus, and from then on the
  // editor has no "active" text editor to insert into.
  const origin = vscode.window.activeTextEditor;

  const prompt = await vscode.window.showInputBox({
    title: 'DocForge - New Document from Prompt',
    prompt: 'Describe the document you want to generate',
    placeHolder: 'e.g. README for a CLI tool called Acme with features: fast, tiny, typed'
  });
  if (!prompt?.trim()) return;

  const format = await pickFormat(config.get<DocFormat>('defaultFormat', 'md'));
  if (!format) return;

  const available = await buildGenerators(context);
  // With AI off there is nothing to choose from, so do not offer a choice that
  // would then be ignored.
  const flow: GeneratorPick | undefined = aiAllowed()
    ? await pickGenerator(available)
    : { forceTemplate: true, preferredId: undefined, generators: available };
  if (!flow) return;

  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(
      'Workspace is not trusted - DocForge used the offline template generator only.'
    );
  } else if (!aiAllowed()) {
    void vscode.window.setStatusBarMessage(
      'DocForge: AI is off (docforge.enableAi), using the built-in templates',
      5000
    );
  }

  if (!flow.forceTemplate && (await hasAvailableAi(flow.generators))) {
    if (!(await confirmSending(prompt))) return;
  }

  const spec = parseDocSpec({
    prompt,
    format,
    tone: config.get<string>('tone', 'neutral'),
    length: config.get<string>('length', 'medium')
  });

  const outcome = await generateWithProgress(spec, flow.generators, {
    forceTemplate: flow.forceTemplate,
    preferredId: flow.preferredId
  });
  if (!outcome) return;

  showPreview(context, spec, flow, outcome, origin);
}

interface GenerateFlags {
  forceTemplate: boolean;
  preferredId: string | undefined;
  /** Receives incremental text from streaming-capable generators. */
  onChunk?: (chunk: string) => void;
  /** Cancels the request from somewhere else than the notification. */
  signal?: AbortSignal;
}

/**
 * Run a generation behind a cancellable progress notification. Failures are
 * reported with what failed, why, and what to do next - never a bare message.
 */
async function generateWithProgress(
  spec: DocSpec,
  generators: Generator[],
  options: GenerateFlags
): Promise<GenerationOutcome | undefined> {
  // Decided here, for every request, so that no caller can forget it.
  const allowNetwork = aiAllowed();
  try {
    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'DocForge: generating…',
        cancellable: true
      },
      async (_progress, token) => {
        // Bridge the editor's cancellation token - and the preview's Cancel
        // button - onto the AbortSignal the core pipeline understands, so that
        // either one aborts the provider request.
        const controller = new AbortController();
        const abort = (): void => controller.abort();
        const sub = token.onCancellationRequested(abort);
        if (options.signal?.aborted) abort();
        options.signal?.addEventListener('abort', abort, { once: true });
        try {
          const outcome = await resolveAndGenerate(spec, {
            generators,
            forceTemplate: options.forceTemplate || !allowNetwork,
            ...(options.preferredId ? { preferredId: options.preferredId } : {}),
            allowNetwork,
            ...(options.onChunk ? { onChunk: options.onChunk } : {}),
            signal: controller.signal
          });
          lastAttempts = outcome.attempts;
          log(`Generated with ${outcome.capability.label}`);
          log(formatAttemptTrail(outcome.attempts));
          offerRecovery(outcome.attempts);
          return outcome;
        } finally {
          sub.dispose();
          options.signal?.removeEventListener('abort', abort);
        }
      }
    );
  } catch (err) {
    if (err instanceof DocForgeError && err.code === 'cancelled') {
      log('Generation cancelled by the user.');
      return undefined;
    }
    if (err instanceof NoGeneratorError) lastAttempts = [...err.attempts];
    const described = describeFailure(err, lastAttempts);
    log(`FAILED: ${described.message}`);
    void vscode.window
      .showErrorMessage(
        `${described.message} ${described.recovery} ${described.dataPreserved}`,
        'Show Logs'
      )
      .then((choice) => {
        if (choice === 'Show Logs') output?.show(true);
      });
    return undefined;
  }
}

/**
 * When a key or a model stopped a provider, the templates still produce a
 * document - but the user should learn about it here, with the fix one click
 * away, and not from the small print of the preview.
 */
function offerRecovery(attempts: readonly GenerationAttempt[]): void {
  const fix = recoveryCommand(attempts);
  const note = describeFallback(attempts);
  if (!fix || !note) return;
  void vscode.window.showWarningMessage(`DocForge: ${note}`, fix.label, 'Show Logs').then((choice) => {
    if (choice === fix.label) void vscode.commands.executeCommand(fix.command);
    else if (choice === 'Show Logs') output?.show(true);
  });
}

function showPreview(
  context: vscode.ExtensionContext,
  spec: DocSpec,
  flow: GeneratorPick,
  initial: GenerationOutcome,
  origin: vscode.TextEditor | undefined
): void {
  const panel = vscode.window.createWebviewPanel(
    'docforge.preview',
    `DocForge - ${initial.document.title}`,
    vscode.ViewColumn.Beside,
    { enableScripts: true }
  );

  let current = initial;
  const tracker = new RequestTracker();
  let inFlight: AbortController | undefined;

  // The editor "Insert" writes into: the one the command started from, or
  // whichever the user went to while the preview was open.
  let target = origin;
  const editorSub = vscode.window.onDidChangeActiveTextEditor((editor) => {
    if (editor) target = editor;
  });

  const post = (message: OutboundMessage): void => {
    void panel.webview.postMessage(message);
  };

  const render = (): void => {
    const fallbackNote = describeFallback(current.attempts);
    panel.webview.html = renderWebviewHtml({
      title: current.document.title,
      bodyHtml: current.document.preview.bodyHtml,
      provenance: current.provenance,
      format: spec.format,
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      summary: summarizeResult(current.result),
      ...(fallbackNote ? { fallbackNote } : {}),
      warnings: current.result.warnings
    });
  };
  render();
  void vscode.window.setStatusBarMessage(current.provenance, 5000);

  panel.onDidDispose(
    () => {
      inFlight?.abort();
      editorSub.dispose();
    },
    undefined,
    context.subscriptions
  );

  panel.webview.onDidReceiveMessage(
    async (raw: unknown) => {
      // Everything from the webview is untrusted input: validate before acting.
      const message = parseInboundMessage(raw);
      if (!message) {
        log('Ignored a malformed webview message.');
        return;
      }

      switch (message.type) {
        case 'insert':
          await insertIntoEditor(current, spec.format, target);
          return;
        case 'save':
          await saveToFile(current, spec.format);
          return;
        case 'copy':
          await vscode.env.clipboard.writeText(current.document.deliverable);
          void vscode.window.setStatusBarMessage('DocForge: copied to clipboard', 3000);
          return;
        case 'cancel':
          inFlight?.abort();
          post({ type: 'state', busy: false });
          return;
        case 'regenerate': {
          const requestId = tracker.next();
          inFlight?.abort();
          const controller = new AbortController();
          inFlight = controller;
          post({ type: 'state', busy: true });

          // Stream into the preview as a draft. Nothing streamed is ever
          // written to disk or rendered as HTML - it is unsanitized until the
          // generation finishes and the pipeline finalizes it.
          let draft = '';
          const next = await generateWithProgress(spec, flow.generators, {
            forceTemplate: flow.forceTemplate,
            preferredId: flow.preferredId,
            signal: controller.signal,
            onChunk: (chunk) => {
              if (!tracker.isCurrent(requestId)) return;
              draft += chunk;
              post({ type: 'draft', text: draft });
            }
          });

          // A newer regenerate superseded this one: drop the stale result rather
          // than letting it overwrite fresher output.
          if (!tracker.isCurrent(requestId)) {
            log(`Discarded stale generation #${requestId}.`);
            return;
          }
          inFlight = undefined;
          if (next) {
            current = next;
            render();
          } else {
            post({ type: 'state', busy: false });
          }
          return;
        }
      }
    },
    undefined,
    context.subscriptions
  );
}

async function insertIntoEditor(
  outcome: GenerationOutcome,
  format: DocFormat,
  target: vscode.TextEditor | undefined
): Promise<void> {
  const deliverable = outcome.document.deliverable;
  if (!target || target.document.isClosed) {
    const doc = await vscode.workspace.openTextDocument({
      content: deliverable,
      language: languageFor(format)
    });
    await vscode.window.showTextDocument(doc);
    return;
  }

  // An editor that is no longer visible cannot be edited; opening its document
  // again brings back the same cursor.
  const editor = vscode.window.visibleTextEditors.includes(target)
    ? target
    : await vscode.window.showTextDocument(target.document);
  const inserted = await editor.edit((edit) => edit.insert(editor.selection.active, deliverable));
  if (inserted) {
    void vscode.window.setStatusBarMessage('DocForge: inserted at the cursor', 3000);
  } else {
    void vscode.window.showErrorMessage(
      'DocForge could not insert the document, because the file is read-only or changed. Use Copy or Save instead.'
    );
  }
}

async function saveToFile(outcome: GenerationOutcome, format: DocFormat): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const name = defaultFileName(outcome.document.title, format);
  const defaultUri = folder ? vscode.Uri.joinPath(folder, name) : undefined;
  const target = await vscode.window.showSaveDialog({
    ...(defaultUri ? { defaultUri } : {}),
    filters: filtersFor(format)
  });
  if (!target) return;

  // The save dialog already confirms an overwrite, but when the file exists and
  // differs, a diff is far more useful than a yes/no prompt.
  const existing = await readIfExists(target);
  if (existing !== undefined && existing !== outcome.document.deliverable) {
    const choice = await vscode.window.showWarningMessage(
      `${target.fsPath} already exists and differs from the generated document.`,
      { modal: true },
      'Show Diff',
      'Overwrite'
    );
    if (choice === 'Show Diff') {
      await showDiff(target, outcome.document.deliverable, format);
      return;
    }
    if (choice !== 'Overwrite') return;
  }

  await vscode.workspace.fs.writeFile(target, Buffer.from(outcome.document.deliverable, 'utf8'));
  void vscode.window.showInformationMessage(`DocForge saved ${target.fsPath}`);
}

async function readIfExists(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
  } catch {
    return undefined;
  }
}

/** Open a side-by-side diff of the existing file against the generated document. */
async function showDiff(target: vscode.Uri, deliverable: string, format: DocFormat): Promise<void> {
  const generated = await vscode.workspace.openTextDocument({
    content: deliverable,
    language: languageFor(format)
  });
  await vscode.commands.executeCommand(
    'vscode.diff',
    target,
    generated.uri,
    'Existing ↔ DocForge output'
  );
}

async function runDiagnostics(context: vscode.ExtensionContext): Promise<void> {
  const generators = await buildGenerators(context);
  const caps = await probeCapabilities(generators);
  const provider = settings.provider();
  const choice = chooseModel(provider, settings.model());

  output?.clear();
  output?.appendLine('DocForge diagnostics');
  output?.appendLine(`Workspace trusted: ${vscode.workspace.isTrusted}`);
  output?.appendLine(`AI allowed: ${aiAllowed()}`);
  output?.appendLine(`Provider: ${providerLabel(provider)}`);
  output?.appendLine(`Model: ${choice.model}${choice.automatic ? ' (automatic)' : ''}`);
  if (choice.warning) output?.appendLine(`  ! ${choice.warning}`);
  for (const each of PROVIDERS) {
    const stored = Boolean(await readKey(context.secrets, each));
    output?.appendLine(`${providerLabel(each)} key stored: ${stored ? 'yes' : 'no'}`);
  }
  output?.appendLine('');
  output?.appendLine('Generators:');
  for (const cap of caps) {
    output?.appendLine(
      `  ${cap.available ? '✓' : '·'} ${cap.label}${cap.detail ? ` - ${cap.detail}` : ''}`
    );
  }
  output?.appendLine('');
  output?.appendLine('Last generation:');
  output?.appendLine(formatDiagnostics(lastAttempts));
  output?.show(true);
}
