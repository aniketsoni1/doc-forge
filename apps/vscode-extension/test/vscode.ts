/**
 * A small stand-in for the `vscode` module, so that the commands can be run from
 * activation to result without an editor. It implements what DocForge uses and
 * nothing else; tests script the user's answers and read back what was shown.
 *
 * It cannot prove how the real editor behaves. What it does prove is what
 * DocForge asks the editor to do.
 */

import manifest from '../package.json';

type Listener<T> = (value: T) => unknown;

/** Settings the editor reads from the user's own settings only. */
const userOnly = new Set(
  manifest.contributes.configuration.flatMap((group) =>
    Object.entries(group.properties as unknown as Record<string, { scope?: string }>)
      .filter(([, property]) => property.scope === 'application')
      .map(([key]) => key.replace('docforge.', ''))
  )
);

class Emitter<T> {
  private readonly listeners = new Set<Listener<T>>();
  readonly event = (listener: Listener<T>, _this?: unknown, bag?: Disposable[]): Disposable => {
    this.listeners.add(listener);
    const disposable = { dispose: () => void this.listeners.delete(listener) };
    bag?.push(disposable);
    return disposable;
  };
  async fire(value: T): Promise<void> {
    for (const listener of [...this.listeners]) await listener(value);
  }
}

interface Disposable {
  dispose(): unknown;
}

interface FakeUri {
  scheme: string;
  path: string;
  fsPath?: string;
}

export interface FakeDocument {
  text: string;
  languageId: string;
  isClosed: boolean;
  readOnly?: boolean;
  getText(range?: { start: number; end: number }): string;
  positionAt(offset: number): number;
  offsetAt(position: number): number;
}

export interface FakeEditor {
  document: FakeDocument;
  selection: { active: number; start: number; end: number; isEmpty: boolean };
  edit(callback: (edit: EditBuilder) => void): Promise<boolean>;
}

interface EditBuilder {
  insert(position: number, text: string): void;
  replace(range: { start: number; end: number }, text: string): void;
}

export interface FakePanel {
  webview: {
    html: string;
    cspSource: string;
    posted: unknown[];
    postMessage(message: unknown): Promise<boolean>;
    onDidReceiveMessage: Emitter<unknown>['event'];
  };
  onDidDispose: Emitter<void>['event'];
  /** Test side: click something in the page. */
  receive(message: unknown): Promise<void>;
  dispose(): Promise<void>;
}

export interface FakeModel {
  id: string;
  name: string;
  vendor: string;
  family: string;
  maxInputTokens: number;
  sendRequest: (
    messages: Array<{ content: string }>,
    options: unknown,
    token: { isCancellationRequested: boolean }
  ) => Promise<{ text: AsyncIterable<string> }>;
}

/** Everything a test can script or inspect. */
export const host = {
  settings: new Map<string, unknown>(),
  workspaceSettings: new Map<string, unknown>(),
  secrets: new Map<string, string>(),
  trusted: true,
  models: [] as FakeModel[],
  /** Answers, in order. A function sees the choices that were offered. */
  picks: [] as Array<(items: Array<Record<string, unknown>>) => unknown>,
  inputs: [] as Array<string | undefined>,
  /** Which button to press in a message, by the message text and its details. */
  onMessage: (_text: string, _buttons: string[], _detail: string): string | undefined => undefined,
  shown: {
    info: [] as string[],
    warning: [] as string[],
    error: [] as string[],
    detail: [] as string[],
    status: [] as string[],
    log: [] as string[],
    picks: [] as Array<Array<Record<string, unknown>>>
  },
  panels: [] as FakePanel[],
  opened: [] as FakeDocument[],
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  executed: [] as string[],
  /** Where the save dialog points to, and what is on the disk. */
  saveTarget: undefined as FakeUri | undefined,
  files: new Map<string, string>(),
  diskError: undefined as Error | undefined,
  /** The texts of the last comparison the editor was asked to show. */
  compared: undefined as { before: string; after: string } | undefined,
  activeEditorChanged: new Emitter<FakeEditor | undefined>()
};

export function resetHost(): void {
  host.settings.clear();
  host.workspaceSettings.clear();
  host.secrets.clear();
  host.commands.clear();
  host.trusted = true;
  host.models = [];
  host.picks = [];
  host.inputs = [];
  host.onMessage = () => undefined;
  host.shown = { info: [], warning: [], error: [], detail: [], status: [], log: [], picks: [] };
  host.panels = [];
  host.opened = [];
  host.executed = [];
  host.compared = undefined;
  host.saveTarget = undefined;
  host.files.clear();
  host.diskError = undefined;
  window.activeTextEditor = undefined;
  window.visibleTextEditors = [];
}

export function createDocument(text: string, languageId = 'markdown'): FakeDocument {
  return {
    text,
    languageId,
    isClosed: false,
    getText(range) {
      return range ? this.text.slice(range.start, range.end) : this.text;
    },
    positionAt: (offset) => offset,
    offsetAt: (position) => position
  };
}

export function createEditor(document: FakeDocument, start = 0, end = start): FakeEditor {
  return {
    document,
    selection: { active: end, start, end, isEmpty: start === end },
    edit(callback) {
      if (document.readOnly) return Promise.resolve(false);
      callback({
        insert(position, text) {
          document.text = document.text.slice(0, position) + text + document.text.slice(position);
        },
        replace(range, text) {
          document.text = document.text.slice(0, range.start) + text + document.text.slice(range.end);
        }
      });
      return Promise.resolve(true);
    }
  };
}

function message(kind: 'info' | 'warning' | 'error') {
  return (text: string, ...rest: unknown[]): Promise<string | undefined> => {
    host.shown[kind].push(text);
    const buttons = rest.filter((item): item is string => typeof item === 'string');
    const options = rest.find((item) => typeof item === 'object') as { detail?: string } | undefined;
    if (options?.detail) host.shown.detail.push(options.detail);
    return Promise.resolve(host.onMessage(text, buttons, options?.detail ?? ''));
  };
}

export const window = {
  activeTextEditor: undefined as FakeEditor | undefined,
  visibleTextEditors: [] as FakeEditor[],
  onDidChangeActiveTextEditor: host.activeEditorChanged.event,
  createOutputChannel: () => ({
    appendLine: (line: string) => void host.shown.log.push(line),
    clear: () => void (host.shown.log = []),
    show: () => undefined,
    dispose: () => undefined
  }),
  showInputBox: (options?: { validateInput?: (value: string) => string | undefined }) => {
    const value = host.inputs.shift();
    // The real box does not close while the validator objects.
    if (value !== undefined && options?.validateInput?.(value)) return Promise.resolve(undefined);
    return Promise.resolve(value);
  },
  showQuickPick: (items: Array<Record<string, unknown>>) => {
    host.shown.picks.push(items);
    return Promise.resolve(host.picks.shift()?.(items));
  },
  showInformationMessage: message('info'),
  showWarningMessage: message('warning'),
  showErrorMessage: message('error'),
  setStatusBarMessage: (text: string) => void host.shown.status.push(text),
  showSaveDialog: () => Promise.resolve(host.saveTarget),
  showTextDocument: (document: FakeDocument) => {
    const editor = createEditor(document);
    window.activeTextEditor = editor;
    window.visibleTextEditors = [editor];
    host.opened.push(document);
    return Promise.resolve(editor);
  },
  withProgress: (_options: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) => {
    const source = new CancellationTokenSource();
    return task({ report: () => undefined }, source.token);
  },
  createWebviewPanel: (): FakePanel => {
    const received = new Emitter<unknown>();
    const disposed = new Emitter<void>();
    const panel: FakePanel = {
      webview: {
        html: '',
        cspSource: 'vscode-resource:',
        posted: [],
        postMessage(value) {
          this.posted.push(value);
          return Promise.resolve(true);
        },
        onDidReceiveMessage: received.event
      },
      onDidDispose: disposed.event,
      receive: (value) => received.fire(value),
      dispose: () => disposed.fire()
    };
    host.panels.push(panel);
    // A webview takes the focus, and a focused webview means that there is no
    // active text editor. The document stays visible beside it.
    window.activeTextEditor = undefined;
    return panel;
  }
};

export const workspace = {
  get isTrusted() {
    return host.trusted;
  },
  workspaceFolders: undefined,
  onDidChangeConfiguration: () => ({ dispose: () => undefined }),
  openTextDocument: (options: { content: string; language: string }) =>
    Promise.resolve(createDocument(options.content, options.language)),
  registerTextDocumentContentProvider: (
    _scheme: string,
    provider: { provideTextDocumentContent: (uri: FakeUri) => string }
  ) => {
    contentProvider = provider;
    return { dispose: () => undefined };
  },
  getConfiguration: () => ({
    get: (key: string, fallback?: unknown) =>
      (userOnly.has(key) ? undefined : host.workspaceSettings.get(key)) ??
      host.settings.get(key) ??
      fallback,
    inspect: (key: string) => ({
      globalValue: host.settings.get(key),
      workspaceValue: host.workspaceSettings.get(key)
    }),
    update: (key: string, value: unknown, where: number) => {
      const store = where === ConfigurationTarget.Workspace ? host.workspaceSettings : host.settings;
      if (value === undefined) store.delete(key);
      else store.set(key, value);
      return Promise.resolve();
    }
  }),
  fs: {
    readFile: (uri: FakeUri) => {
      const text = host.files.get(uri.path);
      return text === undefined
        ? Promise.reject(new Error('no file'))
        : Promise.resolve(Buffer.from(text, 'utf8'));
    },
    writeFile: (uri: FakeUri, data: Uint8Array) => {
      if (host.diskError) return Promise.reject(host.diskError);
      host.files.set(uri.path, Buffer.from(data).toString('utf8'));
      return Promise.resolve();
    }
  }
};

export const commands = {
  registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
    host.commands.set(id, handler);
    return { dispose: () => undefined };
  },
  executeCommand: (id: string, ...args: unknown[]) => {
    host.executed.push(id);
    if (id === 'vscode.diff' && contentProvider) {
      const [before, after] = (args as FakeUri[]).map((uri) =>
        contentProvider?.provideTextDocumentContent(uri)
      );
      host.compared = { before: before ?? '', after: after ?? '' };
    }
    return Promise.resolve();
  }
};

let contentProvider: { provideTextDocumentContent: (uri: FakeUri) => string } | undefined;

export const version = '1.151.1';

export const env = {
  clipboard: { writeText: () => Promise.resolve() },
  openExternal: (uri: unknown) => {
    host.executed.push(`open ${String(uri)}`);
    return Promise.resolve(true);
  }
};
export const extensions = { getExtension: (_id: string): unknown => undefined };
export const lm = {
  selectChatModels: (selector: { id?: string } = {}) =>
    Promise.resolve(host.models.filter((m) => !selector.id || m.id === selector.id))
};

export const LanguageModelChatMessage = { User: (content: string) => ({ content }) };

export class CancellationTokenSource {
  private readonly emitter = new Emitter<void>();
  readonly token = {
    isCancellationRequested: false,
    onCancellationRequested: this.emitter.event
  };
  cancel(): void {
    this.token.isCancellationRequested = true;
    void this.emitter.fire();
  }
  dispose(): void {}
}

export class CancellationError extends Error {}
export class LanguageModelError extends Error {
  readonly code: string;
  constructor(text = '', code = 'unknown') {
    super(text);
    this.code = code;
  }
  static NoPermissions = (text?: string) => new LanguageModelError(text, 'NoPermissions');
  static Blocked = (text?: string) => new LanguageModelError(text, 'Blocked');
  static NotFound = (text?: string) => new LanguageModelError(text, 'NotFound');
}

export class Range {
  constructor(
    readonly start: number,
    readonly end: number
  ) {}
}
export const Uri = {
  parse: (text: string) => text,
  joinPath: (...parts: unknown[]) => parts.join('/'),
  from: (parts: FakeUri): FakeUri => parts
};
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 } as const;
export const ProgressLocation = { Notification: 15 } as const;
export const ViewColumn = { Beside: -2 } as const;
