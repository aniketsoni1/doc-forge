import * as vscode from 'vscode';
import { chooseModel, defaultModelFor, providerLabel, type ModelProvider } from '@dfg/core';
import { ByokGenerator, type ProviderModel } from '@dfg/generator-byok';
import { PROVIDERS, clearKeys, keyProblem, readKey, storeKey, type SecretStore } from './keys';
import { settleOldKey } from './oldKey';
import { log } from './output';
import { listEditorModels } from './generators/lmApi';
import { aiAllowed, settings, updateSetting, updateUserSetting, type AiSource } from './settings';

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

/** Ask for a key and store it. Returns true when there is a new key. */
async function askForKey(secrets: SecretStore, provider: ModelProvider): Promise<boolean> {
  const key = await vscode.window.showInputBox({
    title: `DocForge - ${providerLabel(provider)} API key`,
    prompt: `Stored in the secret storage of the editor, never in settings, and sent to ${providerLabel(provider)} only.`,
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => (value ? keyProblem(provider, value) : undefined)
  });
  if (!key || keyProblem(provider, key)) return false;
  await storeKey(secrets, provider, key);
  return true;
}

/** Ask the provider for its list of models: free, and it fails if the key is wrong. */
async function loadModels(
  provider: ModelProvider,
  key: string,
  title: string
): Promise<ProviderModel[]> {
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title },
    () => new ByokGenerator({ provider, apiKey: key, timeoutMs: 15_000 }).listModels()
  );
}

/** Find out whether a stored key works, before a document depends on it. */
async function checkKey(secrets: SecretStore, provider: ModelProvider): Promise<void> {
  const name = providerLabel(provider);
  const key = await readKey(secrets, provider);
  if (!key) return;
  try {
    const models = await loadModels(provider, key, `DocForge: checking the ${name} key…`);
    void vscode.window.showInformationMessage(
      `The ${name} key works. It can use ${models.length} text models.`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(`The ${name} key could not be checked: ${message}`);
    void vscode.window.showErrorMessage(`The ${name} key could not be used: ${message}`);
  }
}

/** DocForge: Set API Key. */
export async function setApiKeyFlow(secrets: SecretStore): Promise<void> {
  await settleOldKey(secrets, true);
  const provider = await pickProvider('Which provider is the key for?');
  if (!provider || !(await askForKey(secrets, provider))) return;

  const name = providerLabel(provider);
  const check = 'Check Key';
  const use = `Use ${name}`;
  const current = provider === settings.provider();
  const choice = await vscode.window.showInformationMessage(
    current
      ? `DocForge saved the ${name} key.`
      : `DocForge saved the ${name} key. The current provider is still ${providerLabel(settings.provider())}.`,
    ...(current ? [check] : [use, check])
  );
  if (choice === use) await updateUserSetting('provider', provider);
  if (choice === check) await checkKey(secrets, provider);
}

/** DocForge: Clear API Key. */
export async function clearApiKeyFlow(secrets: SecretStore): Promise<void> {
  const stored: ModelProvider[] = [];
  for (const provider of PROVIDERS) if (await readKey(secrets, provider)) stored.push(provider);

  let which: ModelProvider | undefined;
  if (stored.length > 1) {
    const all = 'All keys';
    const pick = await vscode.window.showQuickPick([all, ...stored.map(providerLabel)], {
      placeHolder: 'Which API key should DocForge delete?'
    });
    if (!pick) return;
    which = stored.find((provider) => providerLabel(provider) === pick);
  }
  await clearKeys(secrets, which);
  void vscode.window.showInformationMessage(
    `${which ? `The ${providerLabel(which)} key was` : 'All DocForge API keys were'} deleted from this computer. To make a key useless for everybody, delete it on the page of the provider.`
  );
}

interface SourcePick extends vscode.QuickPickItem {
  aiSource?: AiSource;
  provider?: ModelProvider;
  off?: boolean;
}

/**
 * DocForge: Set Up AI. One place to decide where texts may go: a model of the
 * editor, the user's own key, or nowhere.
 */
export async function setUpAiFlow(secrets: SecretStore): Promise<void> {
  await settleOldKey(secrets, true);
  const editorModels = await listEditorModels();
  const offered = [...new Set(editorModels.map((model) => model.vendor))].join(', ');
  const items: SourcePick[] = [
    {
      label: 'A model that VS Code offers',
      description: offered ? `now: ${offered}` : 'none right now - sign in to one first',
      detail: 'For example GitHub Copilot. No API key needed.',
      aiSource: 'editor'
    }
  ];
  for (const provider of PROVIDERS) {
    items.push({
      label: `My own ${providerLabel(provider)} API key`,
      description: (await readKey(secrets, provider)) ? 'key stored' : 'no key yet',
      detail: `Texts go to ${providerLabel(provider)} and nowhere else.`,
      aiSource: 'apiKey',
      provider
    });
  }
  items.push(
    {
      label: 'Ask me when there is more than one',
      detail: 'DocForge asks before the first text goes to an AI.',
      aiSource: 'ask'
    },
    {
      label: 'No AI',
      detail: 'Only the built-in outlines and transforms. No text leaves this computer.',
      off: true
    }
  );

  const pick = await vscode.window.showQuickPick(items, {
    title: 'DocForge - Set Up AI',
    placeHolder: 'Which AI may DocForge send texts to?',
    matchOnDetail: true
  });
  if (!pick) return;

  const config = vscode.workspace.getConfiguration('docforge');
  if (pick.off) {
    await config.update('enableAi', false, vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage('DocForge works offline now and sends no text to an AI.');
    return;
  }

  if (pick.provider && !(await readKey(secrets, pick.provider))) {
    if (!(await askForKey(secrets, pick.provider))) return;
  }
  // Choosing an AI here is how somebody who switched AI off switches it on again.
  await config.update('enableAi', undefined, vscode.ConfigurationTarget.Global);
  await updateUserSetting('aiSource', pick.aiSource);
  if (!aiAllowed()) {
    void vscode.window.showWarningMessage(
      'Saved, but this project stays offline: it is not trusted, or its settings contain "docforge.enableAi": false.'
    );
  }
  if (pick.provider) {
    await updateUserSetting('provider', pick.provider);
    await checkKey(secrets, pick.provider);
    return;
  }
  void vscode.window.showInformationMessage(
    pick.aiSource === 'editor'
      ? `DocForge uses the models of VS Code${offered ? ` (${offered})` : ', once you are signed in to one'}.`
      : 'DocForge asks when more than one AI is available.'
  );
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
export async function chooseModelFlow(secrets: SecretStore): Promise<void> {
  const provider = settings.provider();
  const name = providerLabel(provider);
  const inUse = chooseModel(provider, settings.model()).model;
  const key = await readKey(secrets, provider);

  let models: ProviderModel[] = [];
  let note = `No ${name} key is stored, so the list of models is not available`;
  if (key) {
    try {
      models = await loadModels(provider, key, `DocForge: asking ${name} for its models…`);
      note = `Model for ${name} (now: ${inUse})`;
    } catch (err) {
      log(`Could not list the models: ${err instanceof Error ? err.message : String(err)}`);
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
