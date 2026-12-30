import * as vscode from 'vscode';
import type { Capability, Generator } from '@dfg/core';
import { providerLabel } from '@dfg/core';
import { probeCapabilities } from '@dfg/agent';
import { ByokGenerator } from '@dfg/generator-byok';
import { createTemplateGenerator } from '@dfg/generator-template';
import { ExtensionGenerator } from './generators/extensionApi';
import { LmApiGenerator, listEditorModels } from './generators/lmApi';
import { assignOldKey, dropOldKey, readKey, unassignedKeyFits, type SecretStore } from './keys';
import { aiAllowed, settings } from './settings';

/**
 * Which AI gets a text is decided here, before anything is sent, and it is always
 * exactly one. The offline templates come with it, because they send nothing.
 */
export interface Ai {
  id: string;
  label: string;
  description?: string;
  /** Where the text goes, as opposed to which model reads it. */
  source: string;
  generator: Generator;
}

/** Every generator DocForge knows, available or not. For the diagnostics. */
export async function allGenerators(secrets: SecretStore): Promise<Generator[]> {
  return [
    new LmApiGenerator(),
    new ExtensionGenerator(),
    await ownKeyGenerator(secrets),
    createTemplateGenerator()
  ];
}

async function ownKeyGenerator(secrets: SecretStore): Promise<Generator> {
  const provider = settings.provider();
  const key = await readKey(secrets, provider);
  const model = settings.model();
  return new ByokGenerator({
    provider,
    ...(key ? { apiKey: key } : {}),
    ...(model ? { model } : {}),
    timeoutMs: settings.requestTimeoutMs()
  });
}

/** The question about an old key is asked once per window, not with every command. */
let askedAboutOldKey = false;

/**
 * An API key from version 0.2.1 or older did not say which provider it was for.
 * When the key itself does not tell either, only the user knows.
 */
export async function settleOldKey(secrets: SecretStore, askAgain = false): Promise<void> {
  const fits = await unassignedKeyFits(secrets);
  if (!fits || (askedAboutOldKey && !askAgain)) return;
  askedAboutOldKey = true;

  const answers = fits.map((provider) => ({ provider, text: `It Is for ${providerLabel(provider)}` }));
  const remove = 'Delete It';
  const choice = await vscode.window.showWarningMessage(
    'DocForge has an API key from an older version that does not say which provider it is for.',
    {
      modal: true,
      detail:
        'Older versions sent it to whichever provider was selected. It is not used any more until you say whose it is. If you have changed the provider since you entered it, replace the key.'
    },
    ...answers.map((answer) => answer.text),
    remove
  );
  if (choice === remove) await dropOldKey(secrets);
  const answer = answers.find((each) => each.text === choice);
  if (answer) await assignOldKey(secrets, answer.provider);
}

/** For tests: a new window has asked nothing yet. */
export function forgetSession(): void {
  askedAboutOldKey = false;
  chosenSource = undefined;
}

/** The AIs that can be used now, the preferred one first. Empty when AI is off. */
export async function availableAis(secrets: SecretStore): Promise<Ai[]> {
  if (!aiAllowed()) return [];
  const source = settings.aiSource();
  const found: Ai[] = [];

  if (source !== 'apiKey') {
    for (const model of await listEditorModels()) {
      found.push({
        id: 'lm-api',
        label: `${model.name || model.family} (VS Code)`,
        description: model.vendor,
        source: `${model.vendor} (VS Code)`,
        generator: new LmApiGenerator({ id: model.id })
      });
    }
    found.push(...(await ifAvailable(new ExtensionGenerator())));
  }
  if (source !== 'editor') {
    await settleOldKey(secrets);
    found.push(...(await ifAvailable(await ownKeyGenerator(secrets))));
  }
  return found;
}

async function ifAvailable(generator: Generator): Promise<Ai[]> {
  const [capability] = (await probeCapabilities([generator])) as [Capability];
  return capability.available
    ? [{ id: capability.id, label: capability.label, source: capability.label, generator }]
    : [];
}

/** Chosen for the edits of this window. */
let chosenSource: string | undefined;

/**
 * The AI for an edit. Asked only when texts could go to more than one place, and
 * then once per window: the question is where a text may go, not which of a
 * dozen models of the same company reads it.
 */
export async function aiForEdit(ais: readonly Ai[]): Promise<Ai | 'cancelled' | undefined> {
  const perSource = ais.filter((ai, i) => ais.findIndex((other) => other.source === ai.source) === i);
  if (perSource.length <= 1) return perSource[0];
  const remembered = perSource.find((ai) => ai.source === chosenSource);
  if (remembered) return remembered;

  const pick = await vscode.window.showQuickPick(
    perSource.map((ai) => ({ label: ai.source, description: ai.label === ai.source ? '' : ai.label, ai })),
    { placeHolder: 'Which AI may see your text? (Always the same one: DocForge: Set Up AI)' }
  );
  if (!pick) return 'cancelled';
  chosenSource = pick.ai.source;
  return pick.ai;
}

/** What to hand to the pipeline: one AI at most, and the offline templates. */
export function generatorsFor(ai: Ai | undefined): Generator[] {
  return [...(ai ? [ai.generator] : []), createTemplateGenerator()];
}
