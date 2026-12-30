# Architecture

One TypeScript core and two thin interfaces. The packages are resolved by path (`@dfg/*` is
`packages/*/src`), so there is no build step during development.

![Architecture](../assets/architecture.png)

## Who does what

| Package | Task | May use |
| --- | --- | --- |
| `core` | Types, checks of input, models and keys, errors, search for credentials | nothing else |
| `document-model` | Sections of Markdown and HTML with exact positions | `core` |
| `render`, `sanitize`, `templates`, `transforms`, `diff`, `reporting` | Pure functions without files or network | `core` |
| `generator-byok` | Requests to Anthropic and OpenAI. The only package that uses the network | `core` |
| `generator-template` | The outline, offline | `core`, `templates` |
| `agent` | Decides what may be sent, runs one generator, checks and finishes the result | all of the above |
| `configuration` | Project file and environment variables | `core` |
| `apps/cli`, `apps/vscode-extension` | Questions, output, files | `agent` and the others |

Two generators live in the extension, because they need the editor: `lmApi.ts` (models of VS Code) and
`extensionApi.ts` (another extension, if it offers an interface).

## A new document

![What happens with a request](../assets/workflow.png)

1. The input is checked and becomes a `DocSpec`.
2. The interface decides who writes: one AI, or nobody. `agent` gets that AI and the outline, never two AIs.
3. `approveSending` is called with the text and the destination directly before a request. The interface
   answers: it looks for credentials, and asks when it has to.
4. The answer is checked. Broken HTML or Markdown gets one attempt at repair. An answer that was cut off
   carries a warning.
5. When the AI fails, the outline is used and the reason is shown. Every step is recorded as a
   `GenerationAttempt`, which is what the diagnostics print.
6. HTML is sanitized, and the preview and the final text are made.

A cancelled request stops everything: somebody who cancels does not want another document.

## A change of an existing document

`runTransform` and `regenerateSection` work on a part of a text. They share the first rules (one AI,
`approveSending`, sanitizing), but not the last resort: without an answer they stop, and nothing changes.

**Positions, not patterns.** `document-model` reads headings with their positions in the file and replaces
exactly that range. The rest is not copied, printed again or normalized, so it stays byte for byte,
including CRLF. A scanner is needed because a `#` in a code block, a comment or front matter is not a
heading, and because a section in HTML must not swallow the end tags of the page around it.

**Sections contain sections.** The normal scope is the text of the section itself (`own`). `all` includes
the subsections and has to be chosen.

**Protected parts.** `keep.ts` takes parts between `docforge:keep` marks out before the text is sent and
puts them back afterwards. If a stand-in is missing or doubled in the answer, the answer is refused.

**Losses.** `losses.ts` compares before and after: code blocks, tables, pictures, links. The user sees a
warning before the change is made.

## Keys and models

- `keys.ts` has one slot in the secret storage for each company. `oldKey.ts` deals with the common slot of
  version 0.2.1: a key that names its company is moved there, with a message for its owner; any other waits
  until the user says whose it is.
- `keyMismatch` in `core` is asked when a key is entered, when it is read from the environment, and before
  each request.
- `generator-byok` keeps the key in a `#private` field, so it cannot be printed with the object. All
  requests go through one function with a fixed address and `redirect: 'manual'`.
- A model is a default with an expiry date. There is one for each company in `models.ts`. When it is gone,
  DocForge asks the company for its list, uses a current one of the same family, and says so.

## Errors

A `ProviderError` has a code (`auth`, `rate_limit`, `network`, `unsupported_model`, ...), a message without
credentials, and what to do next. The interfaces decide by the code, not by the text.

## Settings

Command line: built-in values, `docforge.config.json`, environment, flags. In both interfaces "off" wins:
a project can keep its texts away from an AI, but it cannot switch AI on or choose the company for
somebody else. The settings `docforge.provider` and `docforge.aiSource` therefore have the scope
`application`.

## Start and size

`extension.ts` registers the commands and loads nothing. The first command loads `app.ts` and what it needs.
Every step has to be linear in the size of the text: the tests contain long documents and texts made to
slow down regular expressions.

## Tests

- **Unit tests** (`npm test`) replace the editor, the network and the clock.
- **`npm run test:vscode`** runs the finished package in a real VS Code, with made-up keys and without the
  network.
- **`npm run verify:vsix`** looks into the package.
