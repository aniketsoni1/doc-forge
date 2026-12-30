import * as vscode from 'vscode';
import {
  DocForgeError,
  chooseModel,
  parseDocSpec,
  providerLabel,
  type DocFormat,
  type DocSpec
} from '@dfg/core';
import {
  NoGeneratorError,
  formatAttemptTrail,
  probeCapabilities,
  resolveAndGenerate,
  type GenerationAttempt,
  type GenerationOutcome
} from '@dfg/agent';
import { setPricingOverrides, summarizeResult, type CostModel } from '@dfg/reporting';
import { allGenerators, availableAis, generatorsFor, type Ai } from './ai';
import { countRemotePictures, createNonce, renderWebviewHtml } from './webview';
import { parseInboundMessage, RequestTracker, type OutboundMessage } from './protocol';
import { describeFailure, describeFallback, formatDiagnostics, recoveryCommand } from './errors';
import { defaultFileName, filtersFor, languageFor } from './naming';
import { editSelectionFlow, regenerateSectionFlow } from './editing';
import type { CommandName } from './extension';
import { PROVIDERS, readKey, unassignedKeyFits } from './keys';
import { chooseModelFlow, clearApiKeyFlow, setApiKeyFlow, setUpAiFlow } from './models';
import { log, report, showLogs } from './output';
import { createApprover } from './privacy';
import { aiAllowed, settings } from './settings';

/** The most recent attempt trail, for `DocForge: Run Diagnostics`. */
let lastAttempts: GenerationAttempt[] = [];

/** Carry out a command. Loaded by `extension.ts` when the first one is used. */
export async function run(name: CommandName, context: vscode.ExtensionContext): Promise<void> {
  applyPricingOverrides();
  const { secrets } = context;
  switch (name) {
    case 'newDocument':
      return newDocumentFlow(context);
    case 'improveSelection':
      return editSelectionFlow(await availableAis(secrets));
    case 'regenerateSection':
      return regenerateSectionFlow(await availableAis(secrets));
    case 'setUpAi':
      return setUpAiFlow(secrets);
    case 'setApiKey':
      return setApiKeyFlow(secrets);
    case 'chooseModel':
      return chooseModelFlow(secrets);
    case 'clearApiKey':
      return clearApiKeyFlow(secrets);
    case 'runDiagnostics':
      return runDiagnostics(context);
  }
}

/** Let users correct stale built-in pricing without waiting for a release. */
function applyPricingOverrides(): void {
  const configured = vscode.workspace
    .getConfiguration('docforge')
    .get<Record<string, CostModel>>('pricing', {});
  setPricingOverrides(configured ?? {});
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

/** What writes the document: one AI, or `undefined` for the built-in outlines. */
interface Writer {
  ai: Ai | undefined;
}

/** Ask who writes the document. Without an AI there is nothing to ask. */
async function pickWriter(ais: readonly Ai[]): Promise<Writer | undefined> {
  if (ais.length === 0) return { ai: undefined };
  const items: Array<vscode.QuickPickItem & Writer> = [
    ...ais.map((ai) => ({ label: ai.label, description: ai.description ?? '', ai })),
    {
      label: 'Built-in outline',
      description: 'offline - headings and TODO marks, no AI',
      ai: undefined
    }
  ];
  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: 'Who writes it? Your request goes to that AI only',
    matchOnDescription: true
  });
  return pick ? { ai: pick.ai } : undefined;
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

  const writer = await pickWriter(await availableAis(context.secrets));
  if (!writer) return;

  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(
      'Workspace is not trusted - DocForge used the offline outline only.'
    );
  } else if (!aiAllowed()) {
    void vscode.window.setStatusBarMessage(
      'DocForge: AI is off (docforge.enableAi), using the built-in outlines',
      5000
    );
  }

  const spec = parseDocSpec({
    prompt,
    format,
    tone: config.get<string>('tone', 'neutral'),
    length: config.get<string>('length', 'medium')
  });
  const approveSending = createApprover();

  const outcome = await generateWithProgress(spec, writer, { approveSending });
  if (outcome) showPreview(context, spec, writer, outcome, origin, approveSending);
}

interface GenerateFlags {
  /** Asked before the text goes to an AI. */
  approveSending: (text: string, destination: string) => Promise<boolean>;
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
  writer: Writer,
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
            generators: generatorsFor(writer.ai),
            allowNetwork,
            approveSending: options.approveSending,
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
    if (err instanceof DocForgeError && ['cancelled', 'not_sent'].includes(err.code)) {
      log(err.code === 'not_sent' ? 'Nothing was sent.' : 'Generation cancelled by the user.');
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
        if (choice === 'Show Logs') showLogs();
      });
    return undefined;
  }
}

/**
 * When an AI fails, the built-in outline still produces a document - but the user
 * should learn about it here, with the fix one click away where there is one, and
 * not from the small print of the preview.
 */
function offerRecovery(attempts: readonly GenerationAttempt[]): void {
  const note = describeFallback(attempts);
  if (!note) return;
  const fix = recoveryCommand(attempts);
  const buttons = [...(fix ? [fix.label] : []), 'Show Logs'];
  void vscode.window.showWarningMessage(`DocForge: ${note}`, ...buttons).then((choice) => {
    if (fix && choice === fix.label) void vscode.commands.executeCommand(fix.command);
    else if (choice === 'Show Logs') showLogs();
  });
}

function showPreview(
  context: vscode.ExtensionContext,
  spec: DocSpec,
  writer: Writer,
  initial: GenerationOutcome,
  origin: vscode.TextEditor | undefined,
  approveSending: GenerateFlags['approveSending']
): void {
  const panel = vscode.window.createWebviewPanel(
    'docforge.preview',
    `DocForge - ${initial.document.title}`,
    vscode.ViewColumn.Beside,
    // The page needs no file from the disk, so it gets access to none.
    { enableScripts: true, localResourceRoots: [] }
  );

  let current = initial;
  /** Pictures from the internet are loaded when the user asks for them. */
  let remotePictures = false;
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
      warnings: current.result.warnings,
      remotePictures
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
        case 'pictures':
          remotePictures = countRemotePictures(current.document.preview.bodyHtml) > 0;
          render();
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
          const next = await generateWithProgress(spec, writer, {
            approveSending,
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
            // Another document, another decision.
            remotePictures = false;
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

  try {
    await vscode.workspace.fs.writeFile(target, Buffer.from(outcome.document.deliverable, 'utf8'));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(`Could not save: ${message}`);
    void vscode.window.showErrorMessage(
      `DocForge could not save the file: ${message} The document is still in the preview.`
    );
    return;
  }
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
  const { secrets } = context;
  const caps = await probeCapabilities(await allGenerators(secrets));
  const provider = settings.provider();
  const choice = chooseModel(provider, settings.model());
  const stored = await Promise.all(
    PROVIDERS.map(async (each) => {
      const there = Boolean(await readKey(secrets, each));
      return `${providerLabel(each)} key stored: ${there ? 'yes' : 'no'}`;
    })
  );

  report([
    'DocForge diagnostics',
    `DocForge ${String((context.extension?.packageJSON as { version?: string })?.version ?? '')}, editor ${vscode.version}`,
    `Workspace trusted: ${vscode.workspace.isTrusted}`,
    `AI allowed: ${aiAllowed()}`,
    `AI source: ${settings.aiSource()}`,
    `Provider: ${providerLabel(provider)}`,
    `Model: ${choice.model}${choice.automatic ? ' (automatic)' : ''}`,
    ...(choice.warning ? [`  ! ${choice.warning}`] : []),
    ...stored,
    ...((await unassignedKeyFits(secrets))
      ? ['  ! A key from an older version is not used, because it does not say whose it is. Run DocForge: Set Up AI.']
      : []),
    '',
    'Generators:',
    ...caps.map(
      (cap) => `  ${cap.available ? '✓' : '·'} ${cap.label}${cap.detail ? ` - ${cap.detail}` : ''}`
    ),
    '',
    'Last generation:',
    formatDiagnostics(lastAttempts)
  ]);
}
