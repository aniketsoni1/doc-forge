import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Publishing is a decision, not a side effect. GitHub Desktop sends local tags
 * along with a branch, so a workflow that publishes on a tag would publish on an
 * ordinary push.
 */
const folder = new URL('../../../.github/workflows/', import.meta.url);
const workflows = readdirSync(folder)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(new URL(name, folder), 'utf8').replaceAll('\r\n', '\n') }));

const PUBLISHES =
  /\b(?:vsce|ovsx(?:@[\w.]+)?|npm|yarn|pnpm)\s+publish\b|\bgh release create\b|action-gh-release|VSCE_PAT|OVSX_PAT|NPM_TOKEN/;

/** The names of the events that start a workflow. */
function triggers(text: string): string[] {
  const block = /^on:[^\S\n]*\n((?:[^\S\n]+.*\n|\s*\n|#.*\n)+)/m.exec(text)?.[1] ?? '';
  return [...block.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1] ?? '');
}

describe('workflows', () => {
  it('publish only when somebody starts them by hand', () => {
    const publishing = workflows.filter(({ text }) => PUBLISHES.test(text));
    expect(publishing.map(({ name }) => name)).toEqual(['release.yml']);
    for (const { text } of publishing) expect(triggers(text)).toEqual(['workflow_dispatch']);
  });

  it('ask for the version and publish nothing by default', () => {
    const release = workflows.find(({ name }) => name === 'release.yml')?.text ?? '';
    expect(release).toContain('scripts/check-version.mjs "$VERSION"');
    for (const target of ['vscode-marketplace', 'open-vsx']) {
      expect(release).toMatch(new RegExp(`${target}:\\n(?: {8}.*\\n)*? {8}default: false`));
      expect(release).toContain(`if: inputs.${target}`);
    }
  });

  it('use no secret in a condition, which makes GitHub refuse the whole file', () => {
    for (const { name, text } of workflows) {
      expect(text.match(/^\s*(?:- )?if:.*\bsecrets\./gm) ?? [], name).toEqual([]);
    }
  });

  it('put no typed text into a script', () => {
    for (const { name, text } of workflows) {
      const scripts = [...text.matchAll(/^(\s*)(?:- )?run: \|\n((?:\1\s{2,}.*\n|\s*\n)+)|^\s*(?:- )?run: (?!\|)(.*)$/gm)]
        .map((match) => match[2] ?? match[3] ?? '');
      expect(scripts.filter((script) => /\$\{\{\s*(?:inputs|github\.event)\./.test(script)), name).toEqual([]);
    }
  });
});
