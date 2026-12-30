import type { DocLength } from '@dfg/core';

/**
 * The words of an outline. No randomness: same input → same output - and no
 * filler. Whatever the request does not say is asked for, in one form that can be
 * searched for, instead of being covered up with a sentence that says nothing.
 */

/** Something that is still to be written. */
export function todo(question: string): string {
  return `**TODO:** ${question}`;
}

/** How many open places a text has. */
export function countTodos(markdown: string): number {
  return markdown.split('**TODO:**').length - 1;
}

/** How many of its questions a section shows. */
export function questionsFor(length: DocLength): number {
  return length === 'short' ? 1 : length === 'long' ? 3 : 2;
}

/** How many further sections a template should add for the requested length. */
export function extraSectionsFor(length: DocLength): number {
  return length === 'short' ? 0 : length === 'long' ? 3 : 1;
}

/** A section with a heading and the questions its text should answer. */
export interface OutlineSection {
  heading: string;
  questions: readonly string[];
}

/** Turn a section into Markdown, with as many questions as the length allows. */
export function renderSection(section: OutlineSection, length: DocLength, level = 2): string {
  const questions = section.questions.slice(0, questionsFor(length)).map(todo);
  return [`${'#'.repeat(level)} ${section.heading}`, ...questions].join('\n\n');
}

export function bulletList(items: readonly string[]): string {
  return items.map((item) => `- ${item}`).join('\n');
}
