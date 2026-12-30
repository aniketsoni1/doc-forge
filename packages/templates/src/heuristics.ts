/**
 * What a request says, read without an AI. Everything here is taken from the
 * request; what it does not say stays open and becomes a TODO in the outline.
 */
export interface PromptAnalysis {
  /** Best-effort document title. */
  title: string;
  /** Cleaned subject phrase (prompt minus leading verbs, kinds and prepositions). */
  topic: string;
  /** Items the request lists, for example after "features:". */
  bullets: string[];
  /** Section headings the request asks for with "sections:". */
  requestedSections: string[];
  /** Salient keywords in first-seen order. */
  keywords: string[];
  /** A proper-noun name if the prompt says "called X" / "named X". */
  name?: string;
  /** What that name is: "a CLI tool called Acme" gives "a CLI tool". */
  kind?: string;
  /** A version number such as 2.0 or 1.4.2. */
  version?: string;
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'my', 'our',
  'that', 'this', 'is', 'are', 'be', 'it', 'as', 'by', 'at', 'from', 'about', 'into',
  'write', 'create', 'generate', 'make', 'draft', 'produce', 'compose', 'build',
  'prepare', 'please', 'me', 'document', 'page', 'post', 'using', 'called', 'named'
]);

const LEADING_VERB_RE =
  /^\s*(?:please\s+)?(?:write|create|generate|make|draft|produce|compose|build|prepare|give\s+me)\s+(?:me\s+)?(?:(?:an?|the|some|my|our)\s+)?/i;

/** Kinds of document whose name does not belong in the title. */
const FORMAT_NOUN_RE =
  /^\s*(?:readme(?:\s+file)?|read\s*me|blog\s+post|blog|article|report|analysis|landing\s+page|changelog|change\s*log|release\s+notes|cover\s+letter|letter|email|document)\b\s*/i;

const PREPOSITION_RE = /^(?:about|on|for|to|regarding|describing|of)\s+/i;

/** Words that announce a list: "features: a, b, c". */
const LIST_WORD =
  '(?:feature|section|topic|point|endpoint|command|step|change|fixe|goal|requirement|benefit|finding|question)s?';

const NAMED = '(?:called|named|titled)';

function titleCase(input: string): string {
  const small = new Set(['a', 'an', 'and', 'the', 'for', 'of', 'or', 'to', 'in', 'on', 'with']);
  const words = input.trim().split(/\s+/).filter(Boolean);
  return words
    .map((word, i) => {
      const lower = word.toLowerCase();
      if (i !== 0 && small.has(lower)) return lower;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

/** Extract a proper name from "called X" / "named X", quoted or not. */
function extractName(prompt: string): string | undefined {
  const quoted = new RegExp(`${NAMED}\\s+["'“]([^"'”]{2,60})["'”]`, 'i').exec(prompt);
  if (quoted?.[1]) return quoted[1].trim();
  // A capitalized name, possibly multi-word, ending before a lowercase word like "with".
  const proper = new RegExp(`${NAMED}\\s+([A-Z0-9][\\w-]*(?:\\s+[A-Z0-9][\\w-]*)*)`).exec(prompt);
  if (proper?.[1]) return proper[1].trim();
  // A single lowercase token as a last resort.
  const bare = new RegExp(`${NAMED}\\s+([a-z][\\w-]*)`).exec(prompt);
  return bare?.[1]?.trim();
}

/** "a CLI tool called Acme" says what Acme is. */
function extractKind(prompt: string): string | undefined {
  const before = new RegExp(`^(.*?)\\s+${NAMED}\\s`, 'is').exec(prompt)?.[1];
  // The last article starts the noun: "a README for a CLI tool" → "a CLI tool".
  const kind = before && /(?:^|\s)((?:an?|the|my|our)\s+(?!.*\s(?:an?|the|my|our)\s).{2,60})$/i.exec(before)?.[1];
  return kind ? kind.replace(/\s+/g, ' ') : undefined;
}

/**
 * Split "a, b and c" and "a, b, and c". The last "and" separates two items only
 * where no comma does, so that "log in, and search and replace" gives two.
 */
function splitList(text: string): string[] {
  const parts = text.split(/[,;]/);
  const last = parts.pop() ?? '';
  const andFirst = /^\s*(?:and|&)\s+/i;
  const cut = /^(.*\S)\s+(?:and|&)\s+(.*)$/is.exec(last);
  if (parts.length > 0 && andFirst.test(last)) parts.push(last.replace(andFirst, ''));
  else if (cut?.[1] && cut[2]) parts.push(cut[1], cut[2]);
  else parts.push(last);

  const seen = new Set<string>();
  return parts
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter((part) => {
      const key = part.toLowerCase();
      if (part.length < 2 || part.length > 80 || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);
}

/** Pull the items out of "features: a, b, c", "including x, y and z" or "topic: a, b". */
function extractList(prompt: string): { sections: boolean; items: string[] } {
  const labelled = new RegExp(`\\b(${LIST_WORD})\\s*:\\s*([^\\n]*?)(?:\\.\\s|\\.?$)`, 'im').exec(prompt);
  if (labelled?.[1] && labelled[2]) {
    return { sections: /^section/i.test(labelled[1]), items: splitList(labelled[2]) };
  }
  // One item alone is part of the sentence; two or more are a list.
  for (const loose of [
    /^[^:\n]{3,120}:\s+([^\n]+?)\.?$/m,
    /\b(?:with|including|covering|covers)\s+([^.\n]*)/i
  ]) {
    const items = splitList(loose.exec(prompt)?.[1] ?? '');
    if (items.length > 1) return { sections: false, items };
  }
  return { sections: false, items: [] };
}

function extractKeywords(prompt: string): string[] {
  const words = prompt
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  return [...new Set(words)].slice(0, 12);
}

function deriveTopic(prompt: string): string {
  let topic = prompt.trim().split('\n')[0] ?? '';
  topic = topic.replace(LEADING_VERB_RE, '').replace(/^(?:an?|the)\s+/i, '');
  topic = topic.replace(FORMAT_NOUN_RE, '').replace(PREPOSITION_RE, '');
  topic = topic.replace(/\bfor\s+me\b/gi, '');
  // The list is used elsewhere; without it titles and sentences stay short.
  topic = topic.replace(new RegExp(`[,;]?\\s*\\b(?:with\\s+)?(?:the\\s+)?${LIST_WORD}\\s*:.*$`, 'i'), '');
  topic = topic.replace(/[,;]?\s*\b(?:with|including|featuring|covering|that\s+(?:has|includes))\b.*$/i, '');
  topic = topic.replace(/:\s.*$/, '').replace(/[.,:;\s]+$/g, '').trim();
  return topic || prompt.trim().split('\n')[0]?.trim() || '';
}

/** Analyze a prompt into deterministic, template-ready facts. */
export function analyzePrompt(prompt: string, explicitTitle?: string): PromptAnalysis {
  const name = extractName(prompt);
  const kind = name ? extractKind(prompt) : undefined;
  const topic = deriveTopic(prompt);
  const list = extractList(prompt);
  const version = /\bv?(\d+\.\d+(?:\.\d+)?)\b/i.exec(prompt)?.[1];

  let title = explicitTitle?.trim() || name || '';
  if (!title) {
    const titleSource = topic.replace(/^(?:a|an|the)\s+/i, '');
    title = titleCase(titleSource.split(/\s+/).slice(0, 10).join(' '));
  }
  if (!title) title = 'Untitled Document';

  return {
    title,
    topic,
    bullets: list.sections ? [] : list.items,
    requestedSections: list.sections ? list.items.map(titleCase) : [],
    keywords: extractKeywords(prompt),
    ...(name ? { name } : {}),
    ...(kind ? { kind } : {}),
    ...(version ? { version } : {})
  };
}
