import * as vscode from 'vscode';
import { diffLines, formatDiff, summarizeDiff } from '@dfg/diff';

export type ReviewChoice = 'apply' | 'discard' | 'regenerate';

export interface Change {
  title: string;
  before: string;
  after: string;
  producedBy: string;
  /** Things to know before deciding, such as a lost code block. */
  warnings: readonly string[];
  /** The whole document before and after, for the full comparison. */
  document?: { before: string; after: string; language: string };
}

/** How many lines of a change fit into a message box. */
const PREVIEW_LINES = 30;

const SCHEME = 'docforge-change';
const texts = new Map<string, string>();
let provider: vscode.Disposable | undefined;
let count = 0;

/** Open the editor's own comparison of the document before and after. */
async function showFullChange(change: Required<Pick<Change, 'title' | 'document'>>): Promise<void> {
  provider ??= vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
    provideTextDocumentContent: (uri) => texts.get(uri.path) ?? ''
  });
  count += 1;
  const extension = change.document.language === 'html' ? 'html' : 'md';
  const side = (name: 'before' | 'after'): vscode.Uri => {
    const path = `/${count}/${name}.${extension}`;
    texts.set(path, change.document[name]);
    return vscode.Uri.from({ scheme: SCHEME, path });
  };
  await vscode.commands.executeCommand(
    'vscode.diff',
    side('before'),
    side('after'),
    `DocForge: ${change.title}`,
    { preview: true }
  );
}

/**
 * Show a change and ask what to do with it.
 *
 * It is presented before anything is written, together with what the new text
 * lost, and dismissing the question changes nothing: the destructive path always
 * needs a deliberate click.
 */
export async function reviewChange(change: Change): Promise<ReviewChoice> {
  if (change.before.trim() === change.after.trim()) {
    void vscode.window.showInformationMessage(`DocForge: ${change.title} produced no change.`);
    return 'discard';
  }

  const lines = diffLines(change.before, change.after);
  const summary = `${change.title} (${summarizeDiff(lines)}) via ${change.producedBy}`;
  const preview = formatDiff(lines, { context: 2 }).split('\n');
  const shown = preview.slice(0, PREVIEW_LINES);
  if (preview.length > shown.length) {
    shown.push(`… and ${preview.length - shown.length} more lines`);
  }
  const notes = change.warnings.map((warning) => `⚠ ${warning}`);

  const full = 'Show Full Change';
  const choice = await vscode.window.showInformationMessage(
    summary,
    { modal: true, detail: [...notes, ...(notes.length ? [''] : []), ...shown].join('\n') },
    'Apply',
    ...(change.document ? [full] : []),
    'Regenerate'
  );
  if (choice === 'Apply') return 'apply';
  if (choice === 'Regenerate') return 'regenerate';
  if (choice !== full || !change.document) return 'discard';

  await showFullChange({ title: change.title, document: change.document });
  // Not modal: the user has to be able to scroll through the comparison.
  const later = await vscode.window.showInformationMessage(
    [`${change.title}: apply this change?`, ...change.warnings].join(' '),
    'Apply',
    'Discard'
  );
  return later === 'Apply' ? 'apply' : 'discard';
}
