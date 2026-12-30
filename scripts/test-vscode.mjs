#!/usr/bin/env node
/**
 * Runs the packaged extension in a real editor, with settings and extensions of
 * its own: nothing is read from or written to the editor you work with.
 *
 *   npm run package:vsix
 *   npm run test:vscode                         current stable VS Code (downloaded)
 *   npm run test:vscode -- --version 1.90.0     the oldest supported one
 *   npm run test:vscode -- --installed          the VS Code on this computer
 *   npm run test:vscode -- --vsix file.vsix     another package
 *
 * The keys in the test are made up, and no request leaves the computer.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readZip } from './lib/zip.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const { values: options } = parseArgs({
  options: {
    vsix: { type: 'string', default: join(root, `artifacts/docforge-${version}.vsix`) },
    version: { type: 'string', default: 'stable' },
    installed: { type: 'boolean', default: false },
    /** Only unpack everything into this folder, to run it in another way. */
    prepare: { type: 'string' }
  }
});

/** Where VS Code usually is. On macOS the program is inside the application. */
function installedEditor() {
  if (process.env.VSCODE_PATH) return process.env.VSCODE_PATH;
  const applications = ['/Applications', join(process.env.HOME ?? '', 'Applications')];
  for (const folder of applications) {
    const contents = join(folder, 'Visual Studio Code.app/Contents');
    if (!existsSync(join(contents, 'Info.plist'))) continue;
    const plist = readFileSync(join(contents, 'Info.plist'), 'utf8');
    const program = /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)</.exec(plist)?.[1] ?? 'Electron';
    return join(contents, 'MacOS', program);
  }
  const elsewhere = [
    '/usr/share/code/code',
    join(process.env.LOCALAPPDATA ?? '', 'Programs/Microsoft VS Code/Code.exe'),
    'C:/Program Files/Microsoft VS Code/Code.exe'
  ].find((path) => existsSync(path));
  if (!elsewhere) throw new Error('VS Code was not found. Set VSCODE_PATH to its program file.');
  return elsewhere;
}

/** Unpack the VSIX and put the test into it, because a test sees the API of the folder it is in. */
function prepare(base) {
  const suite = join(root, 'apps/vscode-extension/test/host');
  const extension = join(base, 'extension');
  for (const file of readZip(readFileSync(resolve(options.vsix)))) {
    if (!file.name.startsWith('extension/') || file.name.endsWith('/')) continue;
    const target = join(base, file.name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.read());
  }
  mkdirSync(join(extension, 'host-test'), { recursive: true });
  cpSync(join(suite, 'suite.cjs'), join(extension, 'host-test/suite.cjs'));
  cpSync(join(suite, 'model-provider'), join(base, 'model-provider'), { recursive: true });

  // A project that tries to redirect the texts of its readers.
  mkdirSync(join(base, 'project/.vscode'), { recursive: true });
  writeFileSync(
    join(base, 'project/.vscode/settings.json'),
    JSON.stringify({ 'docforge.provider': 'openai', 'docforge.aiSource': 'apiKey' }, null, 2)
  );
  return {
    extension,
    helper: join(base, 'model-provider'),
    tests: join(extension, 'host-test/suite.cjs'),
    project: join(base, 'project'),
    data: join(base, 'user-data')
  };
}

/** Files below a folder that contain the word from the made-up keys. */
function filesWithKeys(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((path) => readFileSync(path).includes('HOSTTESTONLY'));
}

if (options.prepare) {
  mkdirSync(options.prepare, { recursive: true });
  console.log(JSON.stringify(prepare(resolve(options.prepare)), null, 2));
} else {
  const { runTests } = await import('@vscode/test-electron');
  // A short path: macOS refuses sockets with names of more than 103 characters.
  const base = mkdtempSync(join(realpathSync(process.platform === 'win32' ? tmpdir() : '/tmp'), 'df-'));
  const paths = prepare(base);
  let failed = false;
  try {
    await runTests({
      ...(options.installed
        ? { vscodeExecutablePath: installedEditor() }
        : { version: options.version }),
      extensionDevelopmentPath: [paths.extension, paths.helper],
      extensionTestsPath: paths.tests,
      launchArgs: [
        paths.project,
        `--user-data-dir=${paths.data}`,
        `--extensions-dir=${join(base, 'extensions')}`,
        '--disable-workspace-trust',
        '--disable-telemetry'
      ]
    });
  } catch (error) {
    failed = true;
    console.error(error instanceof Error ? error.message : error);
  }

  const leaks = ['logs', 'User/settings.json', 'User/globalStorage']
    .flatMap((name) => filesWithKeys(join(paths.data, name)))
    .concat(filesWithKeys(paths.project));
  for (const path of leaks) console.error(`A made-up key is readable in ${path}`);
  if (leaks.length === 0) console.log('No made-up key is readable in the logs, the settings or the project.');
  rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  process.exitCode = failed || leaks.length > 0 ? 1 : 0;
}
