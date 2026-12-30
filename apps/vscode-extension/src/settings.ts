import * as vscode from 'vscode';
import {
  DOC_FORMATS,
  DOC_LENGTHS,
  DOC_TONES,
  type DocFormat,
  type DocLength,
  type DocTone,
  type ModelProvider
} from '@dfg/core';

/** Which AI may be used: a model of the editor, the user's own key, or a question. */
export type AiSource = 'ask' | 'editor' | 'apiKey';

/** One place for the settings, so a default cannot differ between two readers. */
export const settings = {
  format: (): DocFormat => oneOf('defaultFormat', DOC_FORMATS, 'md'),
  tone: (): DocTone => oneOf('tone', DOC_TONES, 'neutral'),
  length: (): DocLength => oneOf('length', DOC_LENGTHS, 'medium'),
  provider(): ModelProvider {
    return read<string>('provider', 'anthropic') === 'openai' ? 'openai' : 'anthropic';
  },
  aiSource(): AiSource {
    const value = read<string>('aiSource', 'ask');
    return value === 'editor' || value === 'apiKey' ? value : 'ask';
  },
  /** The configured model id, undefined for "use a current model". */
  model(): string | undefined {
    return read<string>('model', '').trim() || undefined;
  },
  requestTimeoutMs(): number {
    return read<number>('requestTimeoutMs', 120_000);
  }
};

function read<T>(key: string, fallback: T): T {
  return vscode.workspace.getConfiguration('docforge').get<T>(key, fallback) ?? fallback;
}

/** A setting with fixed values. People edit settings.json by hand, so check it. */
function oneOf<T extends string>(key: string, values: readonly T[], fallback: T): T {
  const value = read<unknown>(key, fallback);
  return values.find((each) => each === value) ?? fallback;
}

/**
 * Whether text may go to an AI at all. Read again for every request: the user
 * can switch AI off, or trust can change, while a preview is open.
 *
 * "Off" wins wherever it is said. A project may keep its texts away from AI with
 * its own settings file, but it must not switch AI on for somebody who has
 * switched it off - and that is what a workspace value normally does.
 */
export function aiAllowed(): boolean {
  if (!vscode.workspace.isTrusted) return false;
  const found = vscode.workspace.getConfiguration('docforge').inspect<boolean>('enableAi');
  return ![found?.globalValue, found?.workspaceValue, found?.workspaceFolderValue].includes(false);
}

/** Change a setting where it is defined, so a workspace value is not shadowed. */
export async function updateSetting(key: string, value: string | undefined): Promise<void> {
  const config = vscode.workspace.getConfiguration('docforge');
  const inWorkspace = config.inspect(key)?.workspaceValue !== undefined;
  await config.update(
    key,
    value,
    inWorkspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global
  );
}

/** Change a setting that only the user's own settings may contain. */
export async function updateUserSetting(key: string, value: string | undefined): Promise<void> {
  await vscode.workspace
    .getConfiguration('docforge')
    .update(key, value, vscode.ConfigurationTarget.Global);
}
