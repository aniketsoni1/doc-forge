import * as vscode from 'vscode';
import { findCredentials, type Generator } from '@dfg/core';

/** True when a generator that sends text away could run right now. */
export async function hasAvailableAi(generators: readonly Generator[]): Promise<boolean> {
  for (const generator of generators) {
    const capability = await generator.capability().catch(() => undefined);
    if (capability?.available && capability.requiresNetwork) return true;
  }
  return false;
}

/**
 * Ask before text that seems to contain a credential goes to an AI provider.
 *
 * Selections come out of real files, where a key or a connection string is easy
 * to miss. Once sent, it cannot be taken back - so this is a question, and
 * dismissing it means no.
 */
export async function confirmSending(text: string): Promise<boolean> {
  const kinds = findCredentials(text);
  if (kinds.length === 0) return true;

  const send = 'Send Anyway';
  const choice = await vscode.window.showWarningMessage(
    `This text seems to contain: ${kinds.join(', ')}.`,
    {
      modal: true,
      detail:
        'It would be sent to the AI provider together with the rest of the text. Remove it first, or continue if it is only an example.'
    },
    send
  );
  return choice === send;
}
