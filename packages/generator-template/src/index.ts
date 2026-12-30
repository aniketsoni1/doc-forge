import type { Capability, DocResult, DocSpec, Generator } from '@dfg/core';
import { composeMarkdown, countTodos, extractSections } from '@dfg/templates';
import { renderMarkdown } from '@dfg/render';
import { normalizeMarkdown, sanitizeDocumentHtml } from '@dfg/sanitize';

/**
 * The offline generator. Always available and without a network. It cannot write a
 * document, and does not pretend to: it makes an outline from what the request
 * says and marks everything else as TODO.
 */
export class TemplateGenerator implements Generator {
  readonly id = 'template';

  capability(): Promise<Capability> {
    return Promise.resolve({
      id: 'template',
      available: true,
      label: 'Built-in outline',
      detail: 'Offline: headings, what you said, and TODO marks for the rest',
      requiresNetwork: false,
      features: {
        offline: true,
        // Synchronous and effectively instantaneous, so there is nothing to
        // cancel and no usage to report.
        cancellation: false,
        costReporting: false,
        streaming: false,
        // It composes new documents out of the prompt. Asked to rewrite a
        // paragraph it would quote the instruction back as document text.
        rewrite: false
      }
    });
  }

  generate(spec: DocSpec): Promise<DocResult> {
    const { markdown } = composeMarkdown(spec);
    const normalized = normalizeMarkdown(markdown);
    const sections = extractSections(normalized);
    const open = countTodos(normalized);
    const warnings =
      open > 0
        ? [`This is an outline, made without AI. ${open === 1 ? '1 place is' : `${open} places are`} marked TODO.`]
        : [];

    if (spec.format === 'md') {
      return Promise.resolve({
        content: normalized,
        format: 'md',
        generatorUsed: this.id,
        warnings,
        meta: { sections }
      });
    }

    // For HTML, emit a sanitized *fragment*; @dfg/agent applies the final themed
    // document scaffold uniformly for every generator.
    const fragment = renderMarkdown(normalized);
    const { html } = sanitizeDocumentHtml(fragment);
    return Promise.resolve({
      content: html,
      format: 'html',
      generatorUsed: this.id,
      warnings,
      meta: { sections }
    });
  }
}

export function createTemplateGenerator(): TemplateGenerator {
  return new TemplateGenerator();
}
