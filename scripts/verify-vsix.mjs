#!/usr/bin/env node
/**
 * Looks into the packaged extension before it goes anywhere: is everything there,
 * is nothing there that does not belong, and does no file contain a credential or
 * a trace of the computer it was built on?
 *
 *   npm run verify:vsix [-- file.vsix]
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readZip } from './lib/zip.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;
const path = resolve(process.argv[2] ?? resolve(root, `artifacts/docforge-${version}.vsix`));
const archive = readFileSync(path);
const files = readZip(archive);
const names = files.map((file) => file.name);
const textOf = (name) => files.find((file) => file.name === name)?.read().toString('utf8') ?? '';
const problems = [];

/* What is in there: exactly this. A new file has to be added here on purpose. */
const manifest = JSON.parse(textOf('extension/package.json') || '{}');
const pages = (manifest.contributes?.walkthroughs ?? [])
  .flatMap((walkthrough) => walkthrough.steps)
  .map((step) => step.media?.markdown)
  .filter(Boolean);
const expected = [
  '[Content_Types].xml',
  'extension.vsixmanifest',
  'extension/package.json',
  'extension/readme.md',
  'extension/changelog.md',
  'extension/LICENSE.txt',
  'extension/ThirdPartyNotices.txt',
  'extension/dist/extension.cjs',
  'extension/media/icon.png',
  ...pages.map((page) => `extension/${page}`)
];
for (const name of expected) if (!names.includes(name)) problems.push(`missing: ${name}`);
for (const name of names) if (!expected.includes(name)) problems.push(`does not belong here: ${name}`);

/* The manifest. */
if (manifest.version !== version) problems.push(`the package is ${manifest.version}, the code is ${version}`);
for (const field of ['name', 'publisher', 'engines', 'icon', 'repository', 'main', 'license']) {
  if (!manifest[field]) problems.push(`package.json has no "${field}"`);
}
if (manifest.enabledApiProposals) problems.push('unfinished editor APIs are not allowed in a published extension');
if ((manifest.activationEvents ?? []).includes('*')) problems.push('it would start with every window');
if (!textOf('extension/changelog.md').includes(version)) problems.push('the changelog does not mention this version');

/* The content. Patterns in the code itself, such as those of the redaction, have no key behind them. */
const TRACES = [
  ['an Anthropic key', /\bsk-ant-[A-Za-z0-9]{3,}-[A-Za-z0-9_-]{16,}/],
  ['an OpenAI key', /\bsk-(?:proj-)?[A-Za-z0-9]{20,}/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{20}/],
  ['a made-up key from the tests', /HOSTTESTONLY|TESTONLY0000/],
  ['a folder of the computer it was built on', /\/(?:Users|home|sessions)\/(?!runner\b)[\w.-]+\/|[A-Z]:\\Users\\/],
  ['a mail address', /\b[\w.+-]+@(?:gmail|outlook|hotmail|yahoo|icloud)\.com\b/i],
  ['a source map', /\n\/\/# sourceMappingURL=/]
];
for (const file of files) {
  if (/\.png$/.test(file.name)) continue;
  const text = file.read().toString('utf8');
  for (const [what, pattern] of TRACES) {
    // The licence texts name the authors of the bundled software.
    if (what === 'a mail address' && file.name.endsWith('ThirdPartyNotices.txt')) continue;
    const found = pattern.exec(text);
    if (found) problems.push(`${what} in ${file.name}: ${found[0].slice(0, 12)}…`);
  }
}
if (archive.length > 1024 * 1024) problems.push(`larger than expected: ${(archive.length / 1024).toFixed(0)} KB`);

console.log(path);
for (const file of files) console.log(`${String(file.size).padStart(9)}  ${file.name}`);
console.log(`${files.length} files, ${(archive.length / 1024).toFixed(1)} KB, SHA-256 ${createHash('sha256').update(archive).digest('hex')}`);
if (problems.length > 0) {
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  console.error(`${problems.length} problem(s).`);
  process.exitCode = 1;
} else {
  console.log('Nothing is missing, and nothing is in there that should not be.');
}
