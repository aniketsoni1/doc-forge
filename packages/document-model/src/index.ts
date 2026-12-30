export type { Section, SectionScope, DocumentOutline, Splice } from './types';
export {
  applySplice,
  findBySlug,
  lineEnding,
  sectionAt,
  sectionBody,
  sectionText,
  spliceFor,
  withLineEnding
} from './types';

export { parseMarkdownOutline, headingText, slugify } from './markdown';

export { parseHtmlOutline } from './html';

export { parseOutline, replaceSectionIn } from './outline';
