import * as vscode from 'vscode';
import { redactSecrets } from '@dfg/core';

/**
 * The DocForge output channel. It holds what DocForge did - which generator, how
 * long, which error - and never the text it worked on. People paste logs into
 * issues, so every line is also searched for credentials before it is written.
 */
let channel: vscode.OutputChannel | undefined;

function open(): vscode.OutputChannel {
  channel ??= vscode.window.createOutputChannel('DocForge');
  return channel;
}

export function log(line: string): void {
  open().appendLine(redactSecrets(`[${new Date().toISOString()}] ${line}`));
}

/** Replace the content of the channel and show it. */
export function report(lines: readonly string[]): void {
  open().clear();
  for (const line of lines) open().appendLine(redactSecrets(line));
  open().show(true);
}

export function showLogs(): void {
  open().show(true);
}
