/**
 * Parts of a document that an edit must not touch:
 *
 *   <!-- docforge:keep -->
 *   a table somebody checked by hand
 *   <!-- /docforge:keep -->
 *
 * A marked part is taken out before the text is changed and put back afterwards.
 * An AI therefore neither changes it nor sees it. A mark without an end protects
 * everything up to the end of the text, because that is the mistake that costs
 * nothing.
 */
const KEEP = /<!--\s*docforge:keep\s*-->[\s\S]*?(?:<!--\s*\/docforge:keep\s*-->|$)/gi;
const TOKEN = /DOCFORGE-KEEP-(\d+)/g;

export interface KeptText {
  /** The text with a stand-in for every protected part. */
  text: string;
  /** The protected parts, in order. */
  parts: string[];
}

/** Take the protected parts out of a text. */
export function takeOutKept(text: string): KeptText {
  const parts: string[] = [];
  const open = text.replace(KEEP, (part) => {
    parts.push(part);
    return `DOCFORGE-KEEP-${parts.length}`;
  });
  return { text: open, parts };
}

/**
 * Put the protected parts back. Returns undefined when a stand-in is missing,
 * doubled or in another place: then nobody can say where the part belongs.
 */
export function putBackKept(text: string, parts: readonly string[]): string | undefined {
  const found = [...text.matchAll(TOKEN)].map((match) => Number(match[1]));
  if (found.length !== parts.length || found.some((id, index) => id !== index + 1)) return undefined;
  return text.replace(TOKEN, (_token, id: string) => parts[Number(id) - 1] ?? '');
}

/** True when nothing but protected parts is left. */
export function isAllKept(kept: KeptText): boolean {
  return kept.parts.length > 0 && kept.text.replace(TOKEN, '').trim() === '';
}

/** Change only what is between the protected parts. */
export function changeAroundKept(text: string, change: (piece: string) => string): string {
  const { text: open, parts } = takeOutKept(text);
  if (parts.length === 0) return change(text);
  // Splitting at a group keeps the numbers as every second element.
  return open
    .split(TOKEN)
    .map((piece, index) => {
      if (index % 2 === 1) return parts[Number(piece) - 1] ?? '';
      if (!piece.trim()) return piece;
      const lead = /^\s*/.exec(piece)?.[0] ?? '';
      const tail = /\s*$/.exec(piece)?.[0] ?? '';
      return `${lead}${change(piece.trim()).trim()}${tail}`;
    })
    .join('');
}
