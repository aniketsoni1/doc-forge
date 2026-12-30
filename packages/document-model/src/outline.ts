import type { DocFormat } from '@dfg/core';
import {
  applySplice,
  spliceFor,
  type DocumentOutline,
  type Section,
  type SectionScope
} from './types';
import { parseMarkdownOutline } from './markdown';
import { parseHtmlOutline } from './html';

/** Parse a document of either supported format into an outline. */
export function parseOutline(source: string, format: DocFormat): DocumentOutline {
  return format === 'html' ? parseHtmlOutline(source) : parseMarkdownOutline(source);
}

/**
 * Replace a section's body, leaving every other byte of the document exactly as
 * it was. The heading stays: it is the user's anchor.
 *
 * The caller is responsible for having sanitized an HTML `replacement`, so that
 * this responsibility stays in exactly one place.
 */
export function replaceSectionIn(
  source: string,
  section: Section,
  replacement: string,
  scope: SectionScope = 'all'
): string {
  return applySplice(source, spliceFor(source, section, replacement, scope));
}
