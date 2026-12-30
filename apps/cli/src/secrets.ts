import pc from 'picocolors';
import { findCredentials } from '@dfg/core';
import type { IoContext } from './io';

/**
 * Decide whether a text may be sent to an AI provider.
 *
 * A prompt, and even more a whole file, can carry a key or a password that was
 * never meant to leave the machine. With a terminal DocForge asks; without one
 * it refuses, because a script cannot answer and the text cannot be taken back.
 */
export async function mayLeaveTheMachine(
  io: IoContext,
  text: string,
  opts: { allowSecrets?: boolean; nonInteractive?: boolean }
): Promise<boolean> {
  if (opts.allowSecrets) return true;
  const kinds = findCredentials(text);
  if (kinds.length === 0) return true;

  io.stderr(pc.yellow(`! The text seems to contain: ${kinds.join(', ')}.`));
  if (io.interactive && !opts.nonInteractive) {
    if (await io.confirm('Send it to the AI provider anyway?')) return true;
    io.stderr('Nothing was sent.');
    return false;
  }
  io.stderr(
    pc.red('Nothing was sent. Remove it, use --no-ai, or pass --allow-secrets if this is intended.')
  );
  return false;
}
