import pc from 'picocolors';
import { findCredentials } from '@dfg/core';
import { estimateTokens } from '@dfg/reporting';
import type { IoContext } from './io';

/** From here on it is worth saying how much is sent. */
const LONG_TEXT_TOKENS = 20_000;

/**
 * Decide whether a text may be sent to an AI provider, and say where it goes.
 *
 * A prompt, and even more a whole file, can carry a key or a password that was
 * never meant to leave the machine. With a terminal DocForge asks; without one
 * it refuses, because a script cannot answer and the text cannot be taken back.
 */
export async function mayLeaveTheMachine(
  io: IoContext,
  text: string,
  destination: string,
  opts: { allowSecrets?: boolean; nonInteractive?: boolean }
): Promise<boolean> {
  const kinds = opts.allowSecrets ? [] : findCredentials(text);
  if (kinds.length > 0) {
    io.stderr(pc.yellow(`! The text seems to contain: ${kinds.join(', ')}.`));
    if (!io.interactive || opts.nonInteractive) {
      io.stderr(
        pc.red(
          'Nothing was sent. Remove it, use --no-ai, or pass --allow-secrets if this is intended.'
        )
      );
      return false;
    }
    if (!(await io.confirm('Send it to the AI provider anyway?'))) {
      io.stderr('Nothing was sent.');
      return false;
    }
  }

  const tokens = estimateTokens(text);
  const size = tokens >= LONG_TEXT_TOKENS ? `, about ${tokens.toLocaleString('en-US')} tokens` : '';
  io.stderr(pc.dim(`Sending the text to ${destination}${size}. Use --no-ai to stay offline.`));
  return true;
}
