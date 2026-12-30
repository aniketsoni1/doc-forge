import { resolve } from 'node:path';
import process from 'node:process';
import pc from 'picocolors';
import { probeCapabilities } from '@dfg/agent';
import { providerLabel } from '@dfg/core';
import { ByokGenerator } from '@dfg/generator-byok';
import { listTemplates } from '@dfg/templates';
import { CONFIG_FILE_NAME, DEFAULT_CONFIG, resolveApiKey } from '@dfg/configuration';
import { buildCliLadderFromIo } from '../ladder';
import type { IoContext } from '../io';

/** `docforge doctor` - report environment and generator availability. */
export async function runDoctor(io: IoContext): Promise<number> {
  const { generators, config, hasApiKey, usedConfigFile, configuredModel, ...found } =
    await buildCliLadderFromIo(io);
  const issues = [...found.configIssues, ...found.aiIssues];

  io.stdout(pc.bold('DocForge doctor'));
  io.stdout(`  node            ${process.version}`);
  io.stdout(
    `  config file     ${usedConfigFile ? pc.green(CONFIG_FILE_NAME) : pc.dim('none (using defaults)')}`
  );
  io.stdout(`  provider        ${config.provider}`);
  io.stdout(
    `  model           ${config.model}${configuredModel ? '' : pc.dim(' (DocForge default, no model configured)')}`
  );
  io.stdout(
    `  AI enabled      ${config.aiEnabled ? pc.green('yes') : pc.yellow('no (templates only)')}`
  );
  io.stdout(`  request timeout ${config.requestTimeoutMs}ms`);
  io.stdout(
    `  API key         ${hasApiKey ? pc.green('detected') : pc.yellow('not set (template fallback only)')}`
  );

  if (issues.length) {
    io.stdout('');
    io.stdout(pc.bold(pc.yellow('Config problems')));
    for (const issue of issues) io.stdout(`  ${pc.yellow('!')} ${issue}`);
  }

  io.stdout('');
  io.stdout(pc.bold('Generators'));
  const caps = await probeCapabilities(generators);
  for (const cap of caps) {
    const mark = cap.available ? pc.green('✓') : pc.dim('·');
    const net = cap.requiresNetwork ? pc.dim(' [network]') : '';
    io.stdout(`  ${mark} ${cap.label}${net}${cap.detail ? pc.dim(` - ${cap.detail}`) : ''}`);
    const advertised = Object.entries(cap.features ?? {})
      .filter(([, v]) => v === true)
      .map(([k]) => k);
    if (advertised.length) io.stdout(pc.dim(`      supports: ${advertised.join(', ')}`));
  }

  io.stdout('');
  io.stdout(pc.bold('Templates'));
  for (const t of listTemplates()) {
    io.stdout(`  ${pc.cyan(t.id.padEnd(10))} ${t.description}`);
  }
  return 0;
}

/** `docforge init` - write a starter config file to the current directory. */
export async function runInit(
  io: IoContext,
  opts: { force?: boolean; nonInteractive?: boolean }
): Promise<number> {
  const target = resolve(io.cwd, CONFIG_FILE_NAME);
  const body = `${JSON.stringify(
    {
      defaultFormat: DEFAULT_CONFIG.defaultFormat,
      defaultTone: DEFAULT_CONFIG.defaultTone,
      defaultLength: DEFAULT_CONFIG.defaultLength,
      // true means "when there is a key"; false keeps the project offline.
      aiEnabled: true,
      provider: DEFAULT_CONFIG.provider,
      // Empty on purpose: a model id written here would outlive the model.
      model: '',
      requestTimeoutMs: DEFAULT_CONFIG.requestTimeoutMs
    },
    null,
    2
  )}\n`;

  if ((await io.fileExists(target)) && !opts.force) {
    if (opts.nonInteractive || !io.interactive) {
      io.stderr(pc.red(`${CONFIG_FILE_NAME} already exists. Use --force to overwrite.`));
      return 1;
    }
    if (!(await io.confirm(`Overwrite ${CONFIG_FILE_NAME}?`))) {
      io.stderr('Aborted.');
      return 1;
    }
  }
  await io.writeFile(target, body);
  io.stdout(pc.green(`Wrote ${CONFIG_FILE_NAME}`));
  io.stdout(pc.dim('DocForge reads this file from the working directory on every run.'));
  return 0;
}

/** `docforge models` - ask the provider which models the key can use. */
export async function runModels(
  io: IoContext,
  fetchImpl?: typeof fetch
): Promise<number> {
  const { config, aiIssues } = await buildCliLadderFromIo(io);
  for (const issue of aiIssues) io.stderr(pc.yellow(`! ${issue}`));
  const provider = providerLabel(config.provider);
  const generator = new ByokGenerator({
    provider: config.provider,
    apiKey: resolveApiKey(io.env, config.provider),
    timeoutMs: config.requestTimeoutMs,
    ...(fetchImpl ? { fetchImpl } : {})
  });

  const capability = await generator.capability();
  if (!capability.available) {
    io.stderr(pc.red(`${capability.label}. ${capability.detail ?? ''}`.trim()));
    return 1;
  }

  try {
    const models = await generator.listModels();
    if (models.length === 0) {
      io.stderr(pc.yellow(`${provider} listed no text models for this key.`));
      return 1;
    }
    io.stdout(pc.bold(`${provider} models for this key, newest first`));
    for (const model of models) {
      const current = model.id === config.model ? pc.green(' (in use)') : '';
      const ends = model.retiresOn ? pc.yellow(` - switched off on ${model.retiresOn}`) : '';
      const label = model.label === model.id ? '' : pc.dim(`  ${model.label}`);
      io.stdout(`  ${model.id}${current}${ends}${label}`);
    }
    io.stdout('');
    io.stdout(pc.dim('Use one with --model, DOCFORGE_MODEL or "model" in the config file.'));
    return 0;
  } catch (err) {
    io.stderr(pc.red(err instanceof Error ? err.message : String(err)));
    return 1;
  }
}

/** `docforge configure` - explain how to supply an API key (CLI uses env vars). */
export async function runConfigure(io: IoContext): Promise<number> {
  const { hasApiKey, config } = await buildCliLadderFromIo(io);
  io.stdout(pc.bold('Configuring DocForge (CLI)'));
  io.stdout('');
  io.stdout('The CLI reads AI credentials from environment variables (local-only, never stored):');
  io.stdout(`  ${pc.cyan('ANTHROPIC_API_KEY')}  use Anthropic`);
  io.stdout(`  ${pc.cyan('OPENAI_API_KEY')}     use OpenAI`);
  io.stdout(`  ${pc.cyan('DOCFORGE_API_KEY')}   a key only for DocForge; set DOCFORGE_PROVIDER with it`);
  io.stdout(`  ${pc.cyan('DOCFORGE_PROVIDER')}  anthropic | openai`);
  io.stdout(`  ${pc.cyan('DOCFORGE_AI')}        off = never use AI, on = also where a project says no`);
  io.stdout('');
  io.stdout('Optional overrides:');
  io.stdout(
    `  ${pc.cyan('DOCFORGE_MODEL')}      model id (current: ${config.model}; run ${pc.cyan('docforge models')} for a list)`
  );
  io.stdout(`  ${pc.cyan('DOCFORGE_FORMAT')}     md | html`);
  io.stdout(
    `  ${pc.cyan('DOCFORGE_TIMEOUT_MS')} provider request timeout (current: ${config.requestTimeoutMs})`
  );
  io.stdout('');
  io.stdout(
    `Project defaults live in ${pc.cyan(CONFIG_FILE_NAME)} - run ${pc.cyan('docforge init')} to create one.`
  );
  io.stdout(pc.dim('Precedence: defaults → config file → environment → command-line flags.'));
  io.stdout('');
  io.stdout(
    hasApiKey
      ? pc.green('An API key is currently detected.')
      : pc.yellow('No API key detected - DocForge will use the built-in template generator.')
  );
  io.stdout(pc.dim('Without a key, everything still works offline via templates.'));
  return 0;
}
