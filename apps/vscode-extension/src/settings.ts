import * as vscode from 'vscode';
import type { ModelProvider } from '@dfg/core';

/** One place for the settings, so a default cannot differ between two readers. */
export const settings = {
  provider(): ModelProvider {
    return read<string>('provider', 'anthropic') === 'openai' ? 'openai' : 'anthropic';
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

/**
 * Whether text may go to an AI at all. Read again for every request: the user
 * can switch AI off, or trust can change, while a preview is open.
 */
export function aiAllowed(): boolean {
  return vscode.workspace.isTrusted && read<boolean>('enableAi', true);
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
