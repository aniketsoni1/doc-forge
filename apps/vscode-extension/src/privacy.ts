import * as vscode from 'vscode';
import { findCredentials } from '@dfg/core';
import { estimateTokens } from '@dfg/reporting';

/** From here on a request costs noticeable money, and answers tend to be cut off. */
const LONG_TEXT_TOKENS = 20_000;

/**
 * Ask before a text goes to an AI when there is something to ask about: it seems
 * to contain a credential, or it is very long.
 *
 * Selections come out of real files, where a key or a connection string is easy
 * to miss. Once sent, it cannot be taken back - so this is a question, and
 * dismissing it means no. The answer is remembered for the same text only.
 */
export function createApprover(): (text: string, destination: string) => Promise<boolean> {
  const approved = new Set<string>();
  return async (text, destination) => {
    if (approved.has(text)) return true;
    const kinds = findCredentials(text);
    const tokens = estimateTokens(text);
    if (kinds.length === 0 && tokens < LONG_TEXT_TOKENS) return true;

    const send = 'Send Anyway';
    const about = `It would be sent to ${destination}.`;
    const choice = await vscode.window.showWarningMessage(
      kinds.length > 0
        ? `This text seems to contain: ${kinds.join(', ')}.`
        : `This text is very long: about ${tokens.toLocaleString('en-US')} tokens.`,
      {
        modal: true,
        detail:
          kinds.length > 0
            ? `${about} Remove it first, or continue if it is only an example.`
            : `${about} Such requests cost more, and models often stop before they have rewritten a text of this size. A smaller part works better.`
      },
      send
    );
    if (choice !== send) return false;
    approved.add(text);
    return true;
  };
}
