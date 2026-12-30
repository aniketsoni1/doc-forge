import { Parser } from 'htmlparser2';
import sanitizeHtml from 'sanitize-html';

/** Allowlisted tags for generated document bodies. No script/iframe/form/embed. */
export const ALLOWED_TAGS: readonly string[] = [
  'a', 'abbr', 'address', 'article', 'aside', 'b', 'blockquote', 'br', 'caption', 'cite',
  'code', 'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em',
  'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i',
  'img', 'ins', 'kbd', 'li', 'main', 'mark', 'nav', 'ol', 'p', 'pre', 'q', 's', 'samp',
  'section', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td',
  'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul', 'var', 'wbr'
];

/** The frame of a page. DocForge writes its own, so nobody misses this one. */
const PAGE_FRAME: ReadonlySet<string> = new Set(['html', 'head', 'body', 'title', 'meta', 'style']);

export interface SanitizeResult {
  /** The sanitized HTML fragment. */
  html: string;
  /** What was taken out, in words a person can use: `<script>`, "event handlers". */
  removed: string[];
}

const BASE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [...ALLOWED_TAGS],
  allowedAttributes: {
    a: ['href', 'title', 'name', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    code: ['class'],
    pre: ['class'],
    span: ['class'],
    div: ['class'],
    th: ['scope', 'colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
    ol: ['start'],
    '*': ['id']
  },
  // Links may only point somewhere safe; javascript:/data: are dropped.
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  // Force safe rel on links that open a new tab.
  transformTags: {
    a: (tagName, attribs) => {
      const out: Record<string, string> = { ...attribs };
      if (out.target === '_blank') {
        out.rel = 'noopener noreferrer';
      }
      return { tagName, attribs: out };
    }
  },
  disallowedTagsMode: 'discard',
  // Without "title" here, the title of a complete page becomes its first line.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'title']
};

const allowed: ReadonlySet<string> = new Set(ALLOWED_TAGS);

/** Name what the allowlist takes out of a text, apart from the frame of a page. */
function findRemoved(dirty: string): string[] {
  const removed = new Set<string>();
  const parser = new Parser({
    onopentag(name, attributes) {
      if (!allowed.has(name)) {
        if (!PAGE_FRAME.has(name)) removed.add(`<${name}>`);
        return;
      }
      for (const [attribute, value] of Object.entries(attributes)) {
        if (attribute.startsWith('on')) removed.add('event handlers');
        else if (attribute === 'style') removed.add('inline styles');
        else if (attribute === 'href' || attribute === 'src') {
          // Browsers ignore control characters and spaces in front of a scheme.
          // eslint-disable-next-line no-control-regex
          const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value.replace(/[\x00-\x20]/g, ''))?.[1];
          if (scheme && !/^(?:https?|mailto)$/i.test(scheme)) removed.add(`${scheme.toLowerCase()}: addresses`);
        }
      }
    }
  });
  parser.write(dirty);
  parser.end();
  return [...removed];
}

/**
 * Sanitize an untrusted HTML fragment against the DocForge allowlist. All model
 * output is treated as untrusted before it is written or shown in a webview.
 */
export function sanitizeDocumentHtml(dirty: string): SanitizeResult {
  return { html: sanitizeHtml(dirty, BASE_OPTIONS).trim(), removed: findRemoved(dirty) };
}

/**
 * The hosts a sanitized page loads pictures from. Opening such a page tells them
 * so, and an address can carry text with it.
 */
export function pictureHosts(html: string): string[] {
  const hosts = [...html.matchAll(/<img\b[^<>]*?\ssrc="https?:\/\/([^/"?#]+)/gi)].map((match) =>
    (match[1] ?? '').toLowerCase()
  );
  return [...new Set(hosts)];
}
