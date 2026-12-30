import type { ModelProvider } from '@dfg/core';

/** A model a key can use, reduced to what a person needs to choose one. */
export interface ProviderModel {
  id: string;
  /** Display name, when the provider publishes one. */
  label: string;
  /** Release time in milliseconds, 0 when unknown. */
  releasedAt: number;
  /** ISO date on which the provider will switch the model off, when announced. */
  retiresOn?: string;
}

/**
 * OpenAI lists every model of the account in one place, including the ones for
 * speech, images and embeddings, without saying which can write text. The name
 * is the only signal, so this stays deliberately simple - and "Choose Model"
 * always offers typing an id by hand.
 */
const OPENAI_TEXT_MODEL = /^(?:gpt-\d|chatgpt-|o\d)/;
const OPENAI_OTHER_PURPOSE =
  /(?:audio|realtime|live|transcribe|translate|tts|image|search|instruct|codex|embedding|moderation|vision|computer)/;

function isoDate(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  // OpenAI uses seconds since 1970 for dates, Anthropic RFC 3339 strings.
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10);
}

/** Read a `GET /v1/models` answer. Unknown shapes give an empty list, not an error. */
export function parseModelList(provider: ModelProvider, payload: unknown): ProviderModel[] {
  const rows = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) return [];

  const models: ProviderModel[] = [];
  for (const row of rows as Array<Record<string, unknown> | null>) {
    const id = row?.id;
    if (!row || typeof id !== 'string') continue;

    if (provider === 'anthropic') {
      if (row.lifecycle === 'retired') continue;
      const retiresOn = isoDate(row.retires_at);
      models.push({
        id,
        label: typeof row.display_name === 'string' ? row.display_name : id,
        releasedAt: Date.parse(String(row.created_at)) || 0,
        // The schedule only means something once the model is deprecated.
        ...(row.lifecycle === 'deprecated' && retiresOn ? { retiresOn } : {})
      });
      continue;
    }

    if (!OPENAI_TEXT_MODEL.test(id) || OPENAI_OTHER_PURPOSE.test(id)) continue;
    const retiresOn = isoDate(row.shutdown_date);
    models.push({
      id,
      label: id,
      releasedAt: typeof row.created === 'number' ? row.created * 1000 : 0,
      ...(retiresOn ? { retiresOn } : {})
    });
  }
  return models.sort((a, b) => b.releasedAt - a.releasedAt || a.id.localeCompare(b.id));
}

/** The words of a model id without its version: `claude-sonnet-5-6` → `claude-sonnet`. */
function family(id: string): string {
  return id
    .split('-')
    .filter((part) => !/^\d+(?:\.\d+)*$/.test(part) && part !== 'latest')
    .join('-');
}

/**
 * The newest model of the same family that is not about to be switched off.
 *
 * It never crosses families: a family is a price class, and moving somebody to a
 * more expensive one without asking is not DocForge's decision to make.
 */
export function newestReplacement(
  models: readonly ProviderModel[],
  retired: string
): string | undefined {
  return models.find(
    (model) => model.id !== retired && !model.retiresOn && family(model.id) === family(retired)
  )?.id;
}
