import * as vscode from 'vscode';
import { chooseModel, defaultModelFor, providerLabel, type ModelProvider } from '@dfg/core';
import { ByokGenerator, type ProviderModel } from '@dfg/generator-byok';
import { PROVIDERS, keyProblem, readKey, storeKey } from './keys';
import { settings, updateSetting } from './settings';

/** Ask which provider a key or a model is for, offering the configured one first. */
async function pickProvider(placeHolder: string): Promise<ModelProvider | undefined> {
  const configured = settings.provider();
  const items = [...PROVIDERS]
    .sort((a, b) => Number(b === configured) - Number(a === configured))
    .map((provider) => ({
      label: providerLabel(provider),
      description: provider === configured ? 'current provider' : '',
      provider
    }));
  return (await vscode.window.showQuickPick(items, { placeHolder }))?.provider;
}

/** DocForge: Set API Key. */
export async function setApiKeyFlow(context: vscode.ExtensionContext): Promise<void> {
  const provider = await pickProvider('Which provider is the key for?');
  if (!provider) return;

  const key = await vscode.window.showInputBox({
    title: `DocForge - ${providerLabel(provider)} API key`,
    prompt: 'Stored in VS Code SecretStorage; never written to settings.',
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => (value ? keyProblem(provider, value) : undefined)
  });
  if (!key || keyProblem(provider, key)) return;

  await storeKey(context.secrets, provider, key);
  const saved = `DocForge saved the ${providerLabel(provider)} key.`;
  if (provider === settings.provider()) {
    void vscode.window.showInformationMessage(saved);
    return;
  }

  const use = `Use ${providerLabel(provider)}`;
  const choice = await vscode.window.showInformationMessage(
    `${saved} The current provider is still ${providerLabel(settings.provider())}.`,
    use
  );
  if (choice === use) await updateSetting('provider', provider);
}

interface ModelPick extends vscode.QuickPickItem {
  /** `undefined` means automatic. */
  model?: string;
  typed?: boolean;
}

function describeModel(model: ProviderModel, inUse: string): ModelPick {
  const notes = [
    model.label === model.id ? '' : model.label,
    model.id === inUse ? 'in use' : '',
    model.retiresOn ? `$(warning) switched off on ${model.retiresOn}` : ''
  ].filter(Boolean);
  return { label: model.id, description: notes.join(' - '), model: model.id };
}

/**
 * DocForge: Choose Model. Asks the provider which models the stored key can use,
 * so the list cannot go stale with the extension, and always allows typing an id.
 */
export async function chooseModelFlow(
  context: vscode.ExtensionContext,
  log: (line: string) => void,
  fetchImpl?: typeof fetch
): Promise<void> {
  const provider = settings.provider();
  const name = providerLabel(provider);
  const inUse = chooseModel(provider, settings.model()).model;
  const key = await readKey(context.secrets, provider);

  let models: ProviderModel[] = [];
  let note = `No ${name} key is stored, so the list of models is not available`;
  if (key) {
    try {
      models = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `DocForge: asking ${name} for its models…` },
        () =>
          new ByokGenerator({
            provider,
            apiKey: key,
            timeoutMs: 15_000,
            ...(fetchImpl ? { fetchImpl } : {})
          }).listModels()
      );
      note = `Model for ${name} (now: ${inUse})`;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`Could not list the models: ${message}`);
      note = `${name} did not return its models - you can still type an id`;
    }
  }

  const items: ModelPick[] = [
    {
      label: 'Automatic',
      description: `use a current ${name} model (now: ${defaultModelFor(provider)})`
    },
    ...models.map((model) => describeModel(model, inUse)),
    { label: 'Type a model id…', typed: true }
  ];
  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: note,
    matchOnDescription: true
  });
  if (!pick) return;

  let chosen = pick.model;
  if (pick.typed) {
    const typed = await vscode.window.showInputBox({
      title: `DocForge - ${name} model id`,
      value: inUse,
      validateInput: (value) => chooseModel(provider, value).warning
    });
    if (!typed?.trim()) return;
    chosen = typed.trim();
  }

  await updateSetting('model', chosen);
  void vscode.window.showInformationMessage(
    chosen ? `DocForge now uses ${chosen}.` : `DocForge now uses a current ${name} model.`
  );
}
