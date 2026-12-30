import * as vscode from 'vscode';
import type { DocFormat } from '@dfg/core';
import { DocForgeError } from '@dfg/core';
import {
  NoGeneratorError,
  regenerateSection,
  runTransform,
  type EditResult,
  type SectionResult
} from '@dfg/agent';
import {
  findBySlug,
  parseOutline,
  sectionAt,
  sectionBody,
  type DocumentOutline,
  type Section,
  type SectionScope
} from '@dfg/document-model';
import {
  missingInput,
  transformsForFormat,
  type Transform,
  type TransformContext
} from '@dfg/transforms';
import { aiForEdit, generatorsFor, type Ai } from './ai';
import { reviewChange } from './changes';
import { describeFailure, formatDiagnostics, recoveryCommand } from './errors';
import { formatForLanguage } from './naming';
import { log, showLogs } from './output';
import { createApprover } from './privacy';

interface TransformPick extends vscode.QuickPickItem {
  transform: Transform;
}

/**
 * Offer the transform list, marking which entries work without a provider so the
 * choice is informed rather than a guess that fails afterwards.
 */
async function pickTransform(
  format: DocFormat,
  aiAvailable: boolean
): Promise<Transform | undefined> {
  const items: TransformPick[] = transformsForFormat(format).map((transform) => ({
    label: transform.label,
    description: transform.description,
    ...(transform.kind === 'ai' && !aiAvailable
      ? { detail: '$(warning) Needs an AI - none is available right now' }
      : {}),
    transform
  }));

  // Offline-capable options first when there is no AI to run the rest.
  if (!aiAvailable) {
    items.sort((a, b) => Number(a.transform.kind === 'ai') - Number(b.transform.kind === 'ai'));
  }

  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: aiAvailable
      ? 'Transform the selection…'
      : 'No AI available - built-in transforms are listed first',
    matchOnDescription: true
  });
  return pick?.transform;
}

/** Collect whatever extra input the chosen transform still needs. */
async function collectInput(
  transform: Transform,
  ctx: TransformContext
): Promise<TransformContext | undefined> {
  const needs = missingInput(transform, ctx);
  if (!needs) return ctx;

  if (needs === 'tone') {
    const tone = await vscode.window.showQuickPick(
      ['neutral', 'formal', 'friendly', 'technical', 'marketing'],
      { placeHolder: 'Target tone' }
    );
    return tone ? { ...ctx, tone: tone as TransformContext['tone'] } : undefined;
  }

  const prompts: Record<string, { title: string; placeHolder: string }> = {
    audience: { title: 'Rewrite for audience', placeHolder: 'e.g. non-technical executives' },
    language: { title: 'Translate into', placeHolder: 'e.g. French' },
    instruction: { title: 'Custom instruction', placeHolder: 'e.g. add a worked example' }
  };
  const config = prompts[needs];
  if (!config) return ctx;

  const value = await vscode.window.showInputBox({
    title: config.title,
    placeHolder: config.placeHolder
  });
  if (!value?.trim()) return undefined;
  return { ...ctx, [needs]: value.trim() };
}

/** DocForge: Improve Selected Text - the selection-based editing flow. */
export async function editSelectionFlow(ais: readonly Ai[]): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showWarningMessage('DocForge: open a file and select some text first.');
    return;
  }
  if (editor.selection.isEmpty) {
    void vscode.window.showWarningMessage('DocForge: select some text to transform.');
    return;
  }

  const selectionRange = editor.selection;
  const original = editor.document.getText(selectionRange);
  const source = editor.document.getText();
  const offset = editor.document.offsetAt(selectionRange.start);
  const format = formatForLanguage(editor.document.languageId);

  const transform = await pickTransform(format, ais.length > 0);
  if (!transform) return;

  const context = await collectInput(transform, {
    selection: original,
    format,
    languageId: editor.document.languageId
  });
  if (!context) return;

  const ai = transform.kind === 'ai' ? await aiForEdit(ais) : undefined;
  if (ai === 'cancelled') return;
  const approveSending = createApprover();

  // Regenerate loops here; the other answers leave.
  for (;;) {
    const result: EditResult | undefined = await withCancel(`${transform.label}…`, (signal) =>
      runTransform({ transform, context, generators: generatorsFor(ai), approveSending, signal })
    );
    if (!result) return;
    log(`${transform.label}: ${result.producedBy}`);

    const choice = await reviewChange({
      title: transform.label,
      before: original,
      after: result.text,
      producedBy: result.producedBy,
      warnings: result.warnings,
      document: {
        before: source,
        after: source.slice(0, offset) + result.text + source.slice(offset + original.length),
        language: editor.document.languageId
      }
    });
    if (choice === 'discard') return;
    if (choice === 'regenerate') continue;

    // Re-check the range: the user may have edited while the question was open.
    if (editor.document.getText(selectionRange) !== original) {
      void vscode.window.showWarningMessage(
        'DocForge: the selected text changed in the meantime, so nothing was replaced.'
      );
      return;
    }
    await apply(editor, selectionRange, result.text, `${transform.label} applied`);
    return;
  }
}

/** Write a change, and say so - also when the editor refuses it. */
async function apply(
  editor: vscode.TextEditor,
  range: vscode.Range,
  text: string,
  done: string
): Promise<void> {
  if (await editor.edit((edit) => edit.replace(range, text))) {
    void vscode.window.setStatusBarMessage(`DocForge: ${done}`, 3000);
  } else {
    void vscode.window.showErrorMessage(
      'DocForge could not change the document, because the file is read-only or was closed. Nothing was changed.'
    );
  }
}

/** Run a request behind a notification with a working Cancel button. */
async function withCancel<T>(
  title: string,
  request: (signal: AbortSignal) => Promise<T>
): Promise<T | undefined> {
  try {
    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `DocForge: ${title}`,
        cancellable: true
      },
      async (_progress, token) => {
        const controller = new AbortController();
        const sub = token.onCancellationRequested(() => controller.abort());
        try {
          return await request(controller.signal);
        } finally {
          sub.dispose();
        }
      }
    );
  } catch (err) {
    // The user cancelled, or did not want the text to be sent.
    if (err instanceof DocForgeError && ['cancelled', 'not_sent'].includes(err.code)) return undefined;
    reportEditFailure(err);
    return undefined;
  }
}

function reportEditFailure(err: unknown): void {
  const attempts = err instanceof NoGeneratorError ? err.attempts : [];
  const described = describeFailure(err, attempts);
  log(`FAILED: ${err instanceof Error ? err.message : described.message}`);
  if (attempts.length > 0) log(formatDiagnostics(attempts));

  const fix = recoveryCommand(attempts);
  const actions = [...(fix ? [fix.label] : []), 'Show Logs'];
  void vscode.window
    .showErrorMessage(
      `${described.message} ${described.recovery} ${described.dataPreserved}`,
      ...actions
    )
    .then((choice) => {
      if (choice === 'Show Logs') showLogs();
      else if (fix && choice === fix.label) void vscode.commands.executeCommand(fix.command);
    });
}

/** DocForge: Regenerate Section - pick a heading and rewrite just that section. */
export async function regenerateSectionFlow(ais: readonly Ai[]): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showWarningMessage('DocForge: open a document first.');
    return;
  }

  const source = editor.document.getText();
  const format = formatForLanguage(editor.document.languageId);
  const outline = parseOutline(source, format);
  if (outline.flat.length === 0) {
    void vscode.window.showWarningMessage(
      'DocForge: no headings found, so there is no section to regenerate.'
    );
    return;
  }

  const section = await pickSection(outline, editor);
  if (!section) return;
  const scope = await pickScope(source, section);
  if (!scope) return;

  const instruction = await vscode.window.showInputBox({
    title: `Regenerate "${section.title}"`,
    prompt: 'Optional instruction (leave blank to simply rewrite)',
    placeHolder: 'e.g. make it shorter, add an example'
  });
  if (instruction === undefined) return;

  const ai = await aiForEdit(ais);
  if (ai === 'cancelled') return;
  const title = `Regenerate "${section.title}"`;
  const approveSending = createApprover();

  for (;;) {
    const result: SectionResult | undefined = await withCancel(
      `regenerating "${section.title}"…`,
      (signal) =>
        regenerateSection({
          source,
          section,
          scope,
          format,
          ...(instruction.trim() ? { instruction: instruction.trim() } : {}),
          generators: generatorsFor(ai),
          approveSending,
          signal
        })
    );
    if (!result) return;
    log(`${title}: ${result.producedBy}`);

    const choice = await reviewChange({
      title,
      before: result.originalBody.trim(),
      after: result.newBody,
      producedBy: result.producedBy,
      warnings: result.warnings,
      document: { before: source, after: result.document, language: editor.document.languageId }
    });
    if (choice === 'discard') return;
    if (choice === 'regenerate') continue;

    if (editor.document.getText() !== source) {
      void vscode.window.showWarningMessage(
        'DocForge: the document changed in the meantime, so nothing was replaced.'
      );
      return;
    }

    // Replace only the section's range, not the whole document, so the editor
    // records a tight undo step and unrelated text is provably untouched.
    const { start, end, text } = result.splice;
    const range = new vscode.Range(
      editor.document.positionAt(start),
      editor.document.positionAt(end)
    );
    await apply(editor, range, text, `"${section.title}" regenerated`);
    return;
  }
}

/** Offer the outline, pre-selecting whichever section holds the cursor. */
async function pickSection(
  outline: DocumentOutline,
  editor: vscode.TextEditor
): Promise<Section | undefined> {
  const cursor = editor.document.offsetAt(editor.selection.active);
  const current = sectionAt(outline, cursor);

  const items = outline.flat.map((section) => ({
    label: `${'  '.repeat(Math.max(0, section.level - 1))}${section.title || '(untitled)'}`,
    description: section.path.join(' > '),
    ...(section.slug === current?.slug ? { detail: '$(arrow-right) cursor is here' } : {}),
    slug: section.slug
  }));

  // Put the cursor's section first so the common case is one keypress.
  if (current) {
    const index = items.findIndex((i) => i.slug === current.slug);
    if (index > 0) items.unshift(...items.splice(index, 1));
  }

  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: 'Which section should DocForge regenerate?',
    matchOnDescription: true
  });
  return pick ? findBySlug(outline, pick.slug) : undefined;
}

/**
 * A section can contain others, written by hand with care. Rewriting them is a
 * decision of its own, so it is never the first answer.
 */
async function pickScope(source: string, section: Section): Promise<SectionScope | undefined> {
  const count = section.children.length;
  if (count === 0) return 'own';
  const subsections = `${count} ${count === 1 ? 'subsection' : 'subsections'}`;
  const items: Array<vscode.QuickPickItem & { scope: SectionScope }> = [
    ...(sectionBody(source, section, 'own').trim()
      ? [{ label: `Only the text of "${section.title}"`, description: `${subsections} stay as they are`, scope: 'own' as const }]
      : []),
    { label: `"${section.title}" with ${subsections}`, description: 'everything is rewritten', scope: 'all' }
  ];
  const pick = await vscode.window.showQuickPick(items, { placeHolder: 'How much should change?' });
  return pick?.scope;
}
