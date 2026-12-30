import * as vscode from 'vscode';

/**
 * What runs when the editor starts DocForge: registering the commands, and
 * nothing else. The Markdown parser, the sanitizer and the providers are loaded
 * with the first command that needs them, so an unused DocForge costs nothing.
 */
const COMMANDS = [
  'newDocument',
  'improveSelection',
  'regenerateSection',
  'setUpAi',
  'setApiKey',
  'chooseModel',
  'clearApiKey',
  'runDiagnostics'
] as const;

export type CommandName = (typeof COMMANDS)[number];

export function activate(context: vscode.ExtensionContext): void {
  for (const name of COMMANDS) {
    context.subscriptions.push(
      vscode.commands.registerCommand(`docforge.${name}`, async () => {
        const app = await import('./app');
        await app.run(name, context);
      })
    );
  }
}

export function deactivate(): void {}
