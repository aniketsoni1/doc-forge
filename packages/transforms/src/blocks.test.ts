import { describe, expect, it } from 'vitest';
import {
  addHeadings,
  bulletsToProse,
  executiveSummary,
  joinBlocks,
  proseToBullets,
  splitBlocks,
  tidyWhitespace
} from './index';

/**
 * The offline transforms work on real documents, so they must leave everything
 * that is not prose exactly as it is.
 */
const code = '```bash\nnpm test\n\n# not a heading\nnode ./build.js\n```';
const table = '| a | b |\n| --- | --- |\n| 1. | 2. |';

describe('splitBlocks', () => {
  it('splits a text into the blocks a reader sees', () => {
    const text = [
      '---\ntitle: x\n---',
      '# Title\nIntro text.',
      '- one\n  wrapped\n\n- two',
      code,
      table,
      '> a quote',
      'Under\n-----',
      'Last.'
    ].join('\n\n');
    expect(splitBlocks(text).map((b) => b.kind)).toEqual([
      'other', 'heading', 'prose', 'list', 'code', 'table', 'quote', 'heading', 'prose'
    ]);
    expect(joinBlocks(splitBlocks(text))).toBe(text);
  });

  it('gives back any text unchanged when nothing is changed', () => {
    // A small generator with a fixed seed, so a failure can be repeated.
    const pieces = [
      'Text.', 'More text. And more.', '- item', '  continued', '1. first', '# Head', code, table,
      '> quote', '', '', '   ', '---', '===', '~~~', '    indented', '<div>', '[x]: http://a.b', '| a'
    ];
    let seed = 7;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 500; round++) {
      const lines = Array.from({ length: 1 + next(9) }, () => pieces[next(pieces.length)]);
      const text = lines.join('\n').replace(/\s+$/, '');
      if (text) expect(joinBlocks(splitBlocks(text))).toBe(text);
    }
  });
});

describe('offline transforms on a real document', () => {
  it('to-bullets leaves headings, code, tables and lists alone', () => {
    const out = proseToBullets(`# Title\n\nOne. Two.\n\n${code}\n\n${table}\n\n- kept`);
    expect(out).toBe(`# Title\n\n- One.\n- Two.\n\n${code}\n\n${table}\n\n- kept`);
  });

  it('bullets-to-prose keeps the text around a list and the wrapped lines in it', () => {
    const out = bulletsToProse('Before you start:\n\n- install node\n  version 20\n- run it\n\nDone.');
    expect(out).toBe('Before you start:\n\nInstall node version 20. Finally, run it.\n\nDone.');
  });

  it('add-headings does not write into a code block', () => {
    const out = addHeadings(`Install the tool first.\n\n${code}`);
    expect(out).toBe(`## Install Tool First\n\nInstall the tool first.\n\n${code}`);
  });

  it('add-headings does not add a second heading right under one', () => {
    expect(addHeadings('# Title\nIntro text.')).toBe('# Title\nIntro text.');
  });

  it('executive-summary quotes sentences, not headings, code or tables', () => {
    const out = executiveSummary(`# Title\n\nFirst point. Detail.\n\n${code}\n\n${table}`);
    expect(out).toBe('## Executive Summary\n\n- First point.');
  });

  it('tidyWhitespace does not touch paths, code or a hard line break', () => {
    expect(tidyWhitespace('Run node ./build.js and read the .env file .')).toBe(
      'Run node ./build.js and read the .env file.'
    );
    expect(tidyWhitespace('Use `a , b` here , please')).toBe('Use `a , b` here, please');
    expect(tidyWhitespace('line one  \nline two')).toBe('line one  \nline two');
    expect(tidyWhitespace(`x\n\n\n${code}`)).toBe(`x\n\n${code}`);
  });
});
