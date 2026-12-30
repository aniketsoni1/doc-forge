import type { Template, TemplateContext } from './types';
import {
  bulletList,
  extraSectionsFor,
  renderSection,
  todo,
  type OutlineSection
} from './prose';

/** Join the parts of a document with one blank line between them. */
const document = (...parts: Array<string | undefined | false>): string =>
  parts.filter((part): part is string => Boolean(part)).join('\n\n');

const section = (heading: string, ...questions: string[]): OutlineSection => ({
  heading,
  questions
});

/** A function that renders sections for the length of this document. */
const partsOf =
  ({ spec }: TemplateContext) =>
  (heading: string, ...questions: string[]): string =>
    renderSection(section(heading, ...questions), spec.length);

/**
 * The sections of a document: the ones the request names, or the usual ones for
 * this kind of document, plus further ones for a longer text.
 */
function sectionsFor(
  ctx: TemplateContext,
  usual: readonly OutlineSection[],
  further: readonly OutlineSection[]
): string {
  const requested = ctx.analysis.requestedSections.map((heading) =>
    section(heading, `What should the reader know about "${heading}"?`, 'Which example shows it?')
  );
  const sections = [
    ...(requested.length > 0 ? requested : usual),
    ...further.slice(0, extraSectionsFor(ctx.spec.length))
  ];
  return sections.map((entry) => renderSection(entry, ctx.spec.length)).join('\n\n');
}

/** One sentence about the subject, made of the words of the request - or a question. */
function introduce({ analysis }: TemplateContext): string {
  if (analysis.name && analysis.kind) {
    return `${analysis.name} is ${analysis.kind.replace(/^(?:my|our|the)\s+/i, 'a ')}.`;
  }
  return todo('What is it, and who is it for? One sentence.');
}

const readme: Template = {
  id: 'readme',
  title: 'README',
  description: 'Project README: purpose, features, installation, usage, licence.',
  aliases: ['read-me', 'readme.md', 'project'],
  build(ctx) {
    const { analysis, spec } = ctx;
    const part = partsOf(ctx);
    return document(
      `# ${analysis.name ?? analysis.title}`,
      introduce(ctx),
      '## Features',
      analysis.bullets.length > 0
        ? bulletList(analysis.bullets)
        : todo('What can it do? Three to five points.'),
      part(
        'Installation',
        'How is it installed? Give the exact command.',
        'What has to be there first, and in which version?'
      ),
      part(
        'Usage',
        'What is the smallest example that does something useful? Show the command or the code, and the result.',
        'Which options do people need first?',
        'What does a typical error look like, and what solves it?'
      ),
      spec.length === 'long' &&
        part(
          'Configuration',
          'Which settings exist, and what are their defaults?',
          'Where are they stored?'
        ),
      spec.length !== 'short' &&
        part(
          'Contributing',
          'Where do people report a problem, and how do they propose a change?'
        ),
      part('License', 'Which licence applies? Name it here and add the LICENSE file.')
    );
  }
};

const blog: Template = {
  id: 'blog',
  title: 'Blog post',
  description: 'Article: the point, the problem, the idea, an example, what to remember.',
  aliases: ['post', 'article'],
  build(ctx) {
    const { analysis } = ctx;
    return document(
      `# ${analysis.title}`,
      todo('What will the reader know at the end? Say it in two sentences, without an announcement.'),
      analysis.bullets.length > 0 && bulletList(analysis.bullets),
      sectionsFor(
        ctx,
        [
          section(
            'The problem',
            'What goes wrong, for whom, and how often?',
            'What did you see yourself?'
          ),
          section(
            'The idea',
            'What is the main thought, in plain words?',
            'Why does it work?',
            'What are its limits?'
          ),
          section(
            'An example',
            'Which example can the reader try? Show the input and the result.',
            'What surprised you?'
          )
        ],
        [
          section('What did not work', 'What did you try before, and why was it not enough?'),
          section('Questions', 'What will readers ask, and what is the answer?'),
          section('Sources', 'Where do the facts come from? Add the links.')
        ]
      ),
      partsOf(ctx)('What to remember', 'Which one to three sentences should stay?')
    );
  }
};

const report: Template = {
  id: 'report',
  title: 'Report',
  description: 'Report: summary, findings, analysis, recommendations.',
  aliases: ['analysis', 'memo', 'whitepaper'],
  build(ctx) {
    const { analysis } = ctx;
    return document(
      `# ${analysis.title}`,
      partsOf(ctx)(
        'Summary',
        'What is the result? Three sentences for readers who stop here.',
        'What should be decided?'
      ),
      '## Findings',
      analysis.bullets.length > 0
        ? bulletList(analysis.bullets)
        : todo('What did you find? One point each, with the number or the source behind it.'),
      sectionsFor(
        ctx,
        [
          section(
            'Background',
            'Why was this looked at, and which period and data does it cover?',
            'What was left out?'
          ),
          section(
            'Analysis',
            'What explains the findings?',
            'How sure is that, and what speaks against it?'
          ),
          section(
            'Recommendations',
            'What should happen next, who does it, and by when?',
            'What does it cost?'
          )
        ],
        [
          section('Method', 'How were the data collected and checked?'),
          section('Risks', 'What could make the result wrong?'),
          section('Sources', 'Where do the data come from? Add the links or file names.')
        ]
      )
    );
  }
};

const landing: Template = {
  id: 'landing',
  title: 'Landing page',
  description: 'Landing page: promise, benefits, how it works, first step.',
  aliases: ['landing-page', 'marketing', 'product', 'homepage'],
  build(ctx) {
    const { analysis, spec } = ctx;
    const part = partsOf(ctx);
    const name = analysis.name ?? analysis.title;
    return document(
      `# ${name}`,
      introduce(ctx),
      todo('Which problem does it solve for the visitor? One sentence, without superlatives.'),
      `## Why ${name}`,
      analysis.bullets.length > 0
        ? bulletList(analysis.bullets)
        : todo('Which three advantages can you prove?'),
      part(
        'How it works',
        'What are the three steps from the first click to the result?',
        'What does the visitor have to provide?'
      ),
      spec.length !== 'short' &&
        part('Questions', 'What does it cost?', 'What happens to the data of the visitor?'),
      part('Get started', 'What is the one next step, and where does the button lead?')
    );
  }
};

/** Which part of a changelog an entry belongs to, by its first words. */
function changeKind(entry: string): 'Added' | 'Changed' | 'Fixed' | 'Removed' {
  if (/^(?:fix|fewer|no more|repair)/i.test(entry)) return 'Fixed';
  if (/^(?:remove|drop)/i.test(entry)) return 'Removed';
  if (/^(?:change|faster|improve|better|update|rename|smaller)/i.test(entry)) return 'Changed';
  return 'Added';
}

const changelog: Template = {
  id: 'changelog',
  title: 'Changelog',
  description: 'Release notes in the form of Keep a Changelog.',
  aliases: ['change-log', 'release-notes', 'releases'],
  build({ analysis }) {
    const subject = (analysis.name ?? analysis.topic).replace(/\s+v?\d+\.\d+(?:\.\d+)?\b.*$/i, '');
    const parts = (['Added', 'Changed', 'Fixed', 'Removed'] as const).flatMap((kind) => {
      const entries = analysis.bullets.filter((entry) => changeKind(entry) === kind);
      return entries.length > 0 ? [`### ${kind}`, bulletList(entries)] : [];
    });
    return document(
      '# Changelog',
      `Changes to ${subject}. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).`,
      `## [${analysis.version ?? 'Unreleased'}]`,
      analysis.version &&
        todo('On which date is this version released? Put it behind the number.'),
      ...(parts.length > 0
        ? parts
        : [
            '### Added',
            todo('What is new for the people who use it?'),
            '### Fixed',
            todo('Which problem is gone?')
          ])
    );
  }
};

const letter: Template = {
  id: 'letter',
  title: 'Letter',
  description: 'Letter or cover letter with greeting and sign-off.',
  aliases: ['cover-letter', 'email', 'correspondence'],
  build({ analysis, spec }) {
    return document(
      `# ${analysis.title}`,
      '[Date]',
      `Dear ${spec.variables.recipient ?? '[Name]'},`,
      todo('Why are you writing? Say it in the first sentence.'),
      analysis.bullets.length > 0
        ? bulletList(analysis.bullets)
        : todo('What does the reader need to know? One paragraph with one example.'),
      spec.length !== 'short' && todo('What should the reader do, and by when?'),
      'Kind regards,',
      spec.variables.sender ?? '[Your name]'
    );
  }
};

const runbook: Template = {
  id: 'runbook',
  title: 'Runbook',
  description: 'Runbook: when to use it, steps, how to check, how to go back.',
  aliases: ['playbook', 'procedure', 'how-to'],
  build(ctx) {
    const { analysis, spec } = ctx;
    const part = partsOf(ctx);
    const steps = analysis.bullets.length > 0 ? analysis.bullets : ['First step', 'Second step'];
    return document(
      `# ${analysis.title}`,
      part(
        'When to use it',
        'Which alarm or sign tells you that this runbook is needed?',
        'When is it the wrong one?'
      ),
      part(
        'Before you start',
        'Which access, tools and backups do you need?',
        'Who has to be told?'
      ),
      '## Steps',
      steps
        .map((step, i) => `${i + 1}. ${step}\n\n   ${todo('Which command, and what does it print?')}`)
        .join('\n\n'),
      part('Check the result', 'How do you see that it worked?', 'How long does it take?'),
      part(
        'Go back',
        'How do you undo the steps when something goes wrong?',
        'From which point on is that impossible?'
      ),
      spec.length === 'long' &&
        part('Contacts', 'Who can help, and how do you reach them at night?')
    );
  }
};

const api: Template = {
  id: 'api',
  title: 'API reference',
  description: 'API reference: address, authentication, one part for each endpoint.',
  aliases: ['api-reference', 'api-docs', 'endpoints'],
  build(ctx) {
    const { analysis, spec } = ctx;
    const part = partsOf(ctx);
    const endpoints = analysis.bullets.length > 0 ? analysis.bullets : ['First endpoint'];
    return document(
      `# ${analysis.title}`,
      introduce(ctx),
      part('Address', 'What is the base URL, and which versions exist?'),
      part(
        'Authentication',
        'How does a caller prove who it is? Show the header with a made-up value.',
        'What happens without it?'
      ),
      '## Endpoints',
      ...endpoints.map((endpoint) =>
        renderSection(
          section(
            endpoint,
            'Which method and path? Show a request and its answer.',
            'Which fields are required, and what are their types?',
            'Which errors can it return, and what do they mean?'
          ),
          spec.length,
          3
        )
      ),
      spec.length !== 'short' &&
        part('Limits', 'How many requests are allowed, and what is the answer after that?')
    );
  }
};

const general: Template = {
  id: 'document',
  title: 'Document',
  description: 'Any other document: purpose, sections, next steps.',
  aliases: ['general', 'guide', 'notes'],
  build(ctx) {
    const { analysis } = ctx;
    return document(
      `# ${analysis.title}`,
      partsOf(ctx)('Purpose', 'Who reads this, and what should they be able to do afterwards?'),
      analysis.bullets.length > 0 && bulletList(analysis.bullets),
      sectionsFor(
        ctx,
        [
          section('Background', 'What does the reader have to know first?'),
          section(
            'Details',
            'What are the main points, in the order in which the reader needs them?',
            'Which example shows them?'
          )
        ],
        [
          section('Next steps', 'What happens now, and who does it?'),
          section('Questions', 'What is still open?'),
          section('Sources', 'Where can the reader find more? Add the links.')
        ]
      )
    );
  }
};

export const PRESETS: readonly Template[] = [
  readme,
  blog,
  report,
  landing,
  changelog,
  letter,
  runbook,
  api,
  general
];
