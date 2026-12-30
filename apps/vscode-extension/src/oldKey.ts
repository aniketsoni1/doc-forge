import * as vscode from 'vscode';
import { providerLabel } from '@dfg/core';
import { assignOldKey, dropOldKey, moveOldKey, unassignedKeyFits, type SecretStore } from './keys';
import { settings } from './settings';

/**
 * What to do with the API key of version 0.2.1 or older, which was stored without
 * the name of its company and sent to whichever provider was selected.
 *
 * DocForge has no telemetry and knows nobody's address. The moment it finds such
 * a key is the only one at which it can tell the person who owns it.
 */
const ADVISORY =
  'https://github.com/aniketsoni1/doc-forge/blob/main/docs/advisories/api-key-sent-to-other-provider.md';

/**
 * An old key that names its company is moved there. That happens once, so the
 * message appears once - and it is a warning when the settings show that the key
 * must have gone to the other company.
 */
export async function adoptOldKey(secrets: SecretStore): Promise<void> {
  const owner = await moveOldKey(secrets);
  if (!owner) return;

  const name = providerLabel(owner);
  const selected = settings.provider();
  const more = 'What Happened';
  const answer =
    selected === owner
      ? vscode.window.showInformationMessage(
          `DocForge now keeps one API key for each provider, and yours is stored for ${name}. Did you ever change the provider in version 0.2.1 or older? Then replace the key, because it was sent to the other provider.`,
          more
        )
      : vscode.window.showWarningMessage(
          `Please replace your ${name} API key. DocForge 0.2.1 and older sent it to the selected provider, and that is ${providerLabel(selected)}.`,
          more
        );
  // Not awaited: the message may stay open while the command goes on.
  void answer.then((choice) => {
    if (choice === more) void vscode.env.openExternal(vscode.Uri.parse(ADVISORY));
  });
}

/** The question is asked once per window, not with every command. */
let asked = false;

/** When an old key does not say whose it is, only the user knows. */
export async function settleOldKey(secrets: SecretStore, askAgain = false): Promise<void> {
  const fits = await unassignedKeyFits(secrets);
  if (!fits || (asked && !askAgain)) return;
  asked = true;

  const answers = fits.map((provider) => ({ provider, text: `It Is for ${providerLabel(provider)}` }));
  const remove = 'Delete It';
  const choice = await vscode.window.showWarningMessage(
    'DocForge has an API key from an older version that does not say which provider it is for.',
    {
      modal: true,
      detail: `Older versions sent it to whichever provider was selected, which was Anthropic unless you changed it. If that was not the company of the key, replace the key.\n\nIt is not used any more until you say whose it is.`
    },
    ...answers.map((answer) => answer.text),
    remove
  );
  if (choice === remove) await dropOldKey(secrets);
  const answer = answers.find((each) => each.text === choice);
  if (answer) await assignOldKey(secrets, answer.provider);
}

/** For tests: a new window has asked nothing yet. */
export function forgetQuestion(): void {
  asked = false;
}
