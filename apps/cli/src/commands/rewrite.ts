import { isAbsolute, resolve } from 'node:path';
import pc from 'picocolors';
import { DocForgeError, type DocFormat } from '@dfg/core';
import { runTransform, regenerateSection } from '@dfg/agent';
import { formatTextDiff, isUnchanged, summarizeDiff, diffLines } from '@dfg/diff';
import {
  findBySlug,
  parseOutline,
  replaceSectionIn,
  sectionBody,
  type Section
} from '@dfg/document-model';
import { getTransform, listTransforms, type Transform, type TransformContext } from '@dfg/transforms';
import { buildCliLadderFromIo } from '../ladder';
import { mayLeaveTheMachine } from '../secrets';
import type { IoContext } from '../io';

export interface RewriteOptions {
  /** Path to the file to rewrite. */
  file: string;
  /** Transform id, e.g. `make-concise`. */
  transform?: string;
  /** Restrict the rewrite to one section, by slug or title. */
  section?: string;
  tone?: string;
  audience?: string;
  language?: string;
  instruction?: string;
  /** commander sets this to false when `--no-ai` is passed. */
  ai: boolean;
  /** Send the text even though it seems to contain a credential. */
  allowSecrets?: boolean;
  /** Write the result back instead of printing it. */
  write?: boolean;
  nonInteractive?: boolean;
  force?: boolean;
}

function formatForPath(path: string): DocFormat {
  return /\.html?$/i.test(path) ? 'html' : 'md';
}

/** `docforge transforms` - list the available operations. */
export function runTransforms(io: IoContext): number {
  io.stdout(pc.bold('DocForge transforms'));
  io.stdout('');
  const width = Math.max(...listTransforms().map((t) => t.id.length));
  for (const transform of listTransforms()) {
    const badge = transform.kind === 'deterministic' ? pc.green('offline') : pc.dim('needs AI');
    io.stdout(`  ${pc.cyan(transform.id.padEnd(width))}  ${badge}  ${transform.description}`);
  }
  io.stdout('');
  io.stdout(pc.dim('Offline transforms work with --no-ai and need no API key.'));
  return 0;
}

/**
 * `docforge rewrite` - apply a transform to a file, or to one section of it.
 *
 * Mirrors the extension's flow: never write without showing the change first,
 * and require `--force` in a non-interactive context so automation cannot
 * silently rewrite a file.
 */
export async function runRewrite(opts: RewriteOptions, io: IoContext): Promise<number> {
  const transformId = opts.transform ?? 'improve-clarity';
  const transform = getTransform(transformId as never);
  if (!transform) {
    io.stderr(pc.red(`Unknown transform "${transformId}".`));
    io.stderr(pc.dim('Run `docforge transforms` to see the available ids.'));
    return 1;
  }

  const path = isAbsolute(opts.file) ? opts.file : resolve(io.cwd, opts.file);
  if (!(await io.fileExists(path))) {
    io.stderr(pc.red(`No such file: ${opts.file}`));
    return 1;
  }

  const source = await io.readFile(path);
  const format = formatForPath(path);
  const { generators, config, configIssues, hasApiKey } = await buildCliLadderFromIo(io);
  for (const issue of configIssues) io.stderr(pc.yellow(`! ${issue}`));

  // Without --transform, --section means "regenerate this section".
  const regenerate = Boolean(opts.section) && opts.transform === undefined;
  const usesAi = regenerate || transform.kind === 'ai';
  const allowNetwork = opts.ai && config.aiEnabled;

  try {
    if (usesAi && allowNetwork && hasApiKey) {
      const leaving = opts.section ? sectionBody(source, findSection(source, format, opts)) : source;
      const sent = `${opts.instruction ?? ''}\n${leaving}`;
      if (!(await mayLeaveTheMachine(io, sent, opts))) return 1;
    }

    const { updated, before, after, producedBy, warnings } = regenerate
      ? await regenerateOne(source, format, opts, generators, allowNetwork)
      : await applyTransform(source, format, transform, opts, generators, allowNetwork);

    io.stderr(pc.cyan(`Rewritten with: ${producedBy}`));
    for (const warning of warnings) io.stderr(pc.yellow(`! ${warning}`));

    if (isUnchanged(before, after)) {
      io.stdout(pc.dim('No changes.'));
      return 0;
    }

    const lines = diffLines(before, after);
    io.stderr(pc.bold(`\nProposed changes (${summarizeDiff(lines)}):`));
    io.stderr(
      formatTextDiff(before, after, {
        decorate: (line, rendered) =>
          line.op === 'add' ? pc.green(rendered) : line.op === 'remove' ? pc.red(rendered) : rendered
      })
    );

    if (!opts.write) {
      io.stdout(updated);
      return 0;
    }

    if (!opts.force) {
      if (opts.nonInteractive || !io.interactive) {
        io.stderr(pc.red(`Refusing to rewrite ${opts.file} without --force.`));
        return 1;
      }
      if (!(await io.confirm(`Apply these changes to ${opts.file}?`))) {
        io.stderr('Aborted.');
        return 1;
      }
    }

    await io.writeFile(path, updated);
    io.stdout(pc.green(`Rewrote ${opts.file}`));
    return 0;
  } catch (err) {
    if (err instanceof DocForgeError && err.code === 'cancelled') {
      io.stderr(pc.yellow('Cancelled - nothing was written.'));
      return 130;
    }
    io.stderr(pc.red(err instanceof Error ? err.message : String(err)));
    return 1;
  }
}

interface RewriteOutcome {
  updated: string;
  before: string;
  after: string;
  producedBy: string;
  warnings: string[];
}

type Generators = Awaited<ReturnType<typeof buildCliLadderFromIo>>['generators'];

/** Find the section named by `--section`, by slug or by title. */
function findSection(source: string, format: DocFormat, opts: RewriteOptions): Section {
  const outline = parseOutline(source, format);
  const wanted = (opts.section ?? '').toLowerCase();
  const section =
    findBySlug(outline, wanted) ??
    outline.flat.find((s) => s.title.toLowerCase() === wanted);

  if (!section) {
    const available = outline.flat.map((s) => s.slug).join(', ');
    throw new DocForgeError(
      'unknown_section',
      `No section "${opts.section}". Available: ${available || '(none)'}`
    );
  }
  return section;
}

/** Apply a transform to the whole file, or to the body of one section of it. */
async function applyTransform(
  source: string,
  format: DocFormat,
  transform: Transform,
  opts: RewriteOptions,
  generators: Generators,
  allowNetwork: boolean
): Promise<RewriteOutcome> {
  const section = opts.section ? findSection(source, format, opts) : undefined;
  const selection = section ? sectionBody(source, section) : source;
  const context: TransformContext = {
    selection,
    format,
    ...(opts.tone ? { tone: opts.tone as TransformContext['tone'] } : {}),
    ...(opts.audience ? { audience: opts.audience } : {}),
    ...(opts.language ? { language: opts.language } : {}),
    ...(opts.instruction ? { instruction: opts.instruction } : {})
  };

  const result = await runTransform({
    transform,
    context,
    generators,
    allowNetwork,
    forceDeterministic: !opts.ai
  });

  if (section) {
    return {
      updated: replaceSectionIn(source, section, result.text, format),
      before: selection,
      after: result.text,
      producedBy: result.producedBy,
      warnings: result.warnings
    };
  }

  // Diff what would actually land on disk, so a purely cosmetic difference in
  // trailing whitespace is not reported to the user as a change.
  const updated = `${result.text.replace(/\s+$/, '')}\n`;
  return {
    updated,
    before: source,
    after: updated,
    producedBy: result.producedBy,
    warnings: result.warnings
  };
}

async function regenerateOne(
  source: string,
  format: DocFormat,
  opts: RewriteOptions,
  generators: Generators,
  allowNetwork: boolean
): Promise<RewriteOutcome> {
  const section = findSection(source, format, opts);
  const result = await regenerateSection({
    source,
    section,
    format,
    ...(opts.instruction ? { instruction: opts.instruction } : {}),
    generators,
    allowNetwork
  });

  return {
    updated: result.document,
    before: sectionBody(source, section),
    after: result.newBody,
    producedBy: result.producedBy,
    warnings: result.warnings
  };
}

/** `docforge outline` - print a document's heading structure. */
export async function runOutline(file: string, io: IoContext): Promise<number> {
  const path = isAbsolute(file) ? file : resolve(io.cwd, file);
  if (!(await io.fileExists(path))) {
    io.stderr(pc.red(`No such file: ${file}`));
    return 1;
  }
  const source = await io.readFile(path);
  const outline = parseOutline(source, formatForPath(path));

  if (outline.flat.length === 0) {
    io.stdout(pc.dim('No headings found.'));
    return 0;
  }
  for (const section of outline.flat) {
    const indent = '  '.repeat(Math.max(0, section.level - 1));
    io.stdout(`${indent}${section.title || '(untitled)'}  ${pc.dim(section.slug)}`);
  }
  return 0;
}
