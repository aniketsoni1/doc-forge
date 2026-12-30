#!/usr/bin/env node
/**
 * One version everywhere: the packages, the command line, both changelogs, and -
 * when it is given - the version somebody typed to release it.
 *
 *   node scripts/check-version.mjs [version]
 */
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const version = JSON.parse(read('package.json')).version;
const problems = [];

const typed = process.argv[2]?.trim().replace(/^v/, '');
if (typed && typed !== version) problems.push(`you typed ${typed}, the code says ${version}`);

const extension = JSON.parse(read('apps/vscode-extension/package.json')).version;
if (extension !== version) problems.push(`the extension says ${extension}`);
if (!read('apps/cli/src/version.ts').includes(`'${version}'`)) {
  problems.push('apps/cli/src/version.ts says something else');
}
for (const path of ['CHANGELOG.md', 'apps/vscode-extension/CHANGELOG.md']) {
  if (!new RegExp(`^## \\[?${version.replaceAll('.', '\\.')}\\b`, 'm').test(read(path))) {
    problems.push(`${path} has no section for ${version}`);
  }
}

if (problems.length > 0) {
  console.error(`Version ${version}:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exitCode = 1;
} else {
  console.log(`Version ${version} everywhere.`);
}
