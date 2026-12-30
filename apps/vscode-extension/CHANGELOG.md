# Changelog

All notable changes to the DocForge VS Code extension are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0]

### Security

- **An API key could be sent to the other provider.** There was one key for both, and it went to whichever
  was selected: an Anthropic key to OpenAI, or the other way round. Keys are now separate, compared with
  the company before they are stored and before they are sent, and an old key that does not say whose it is
  is not used until you decide. **[Read whether you have to replace your key.](https://github.com/aniketsoni1/doc-forge/blob/main/docs/advisories/api-key-sent-to-other-provider.md)**
- Projects can no longer choose the company. `docforge.provider` counts in your user settings only.
- Keys are sent to fixed addresses, and a redirect is not followed. A key can no longer appear in an error
  message, for example when it contained a line break.
- A text goes to one AI, the one you chose. When it failed, the next one used to get the same text without a
  question.
- DocForge asks before it sends a text that looks as if it contained a key, a token or a password: in settings,
  JSON, commands, headers and addresses, and over several lines. The same search cleans every message and the log.
- `docforge.enableAi: false` was ignored by **Regenerate** in the preview, and a project could switch AI on
  for somebody who had switched it off. Off always wins now.
- The preview loads pictures from the internet only when you ask for it.

### Added

- **Set Up AI**: one place to choose a model of VS Code, your own key, or no AI. New setting
  `docforge.aiSource`.
- **Choose Model** lists the models your key can use, with the date on which old ones are switched off.
  *Set API Key* can check a key without sending a text.
- `<!-- docforge:keep -->` ... `<!-- /docforge:keep -->` protects a part of a document: an AI neither changes
  it nor sees it.
- **Regenerate Section** leaves the subsections as they are, unless you choose otherwise.
- **Show Full Change** opens the comparison of VS Code before you decide, and a warning tells you when a code
  block, a table, a picture or a link is gone.
- Outlines for a runbook, an API reference and other documents.
- A short tour under *Help > Welcome*.

### Changed

- **The offline result is an outline.** It used to claim things nobody had said, such as `npm install`,
  Apache-2.0 or "works offline". Now it contains what your request says, and a **TODO** with a question for
  the rest.
- The shortcuts are `Ctrl+Alt+D` and `Ctrl+Alt+R` on every system. On macOS the old ones hid the Dock and
  opened the chat of VS Code.
- An empty `docforge.model` means a current model. A request may take 120 seconds, because current models
  think first.
- DocForge starts in less than half the time, and does nothing until you use it.

### Fixed

- **The default model did not exist any more**, and the same name was sent to both companies. When a model is
  switched off in future, DocForge asks for a current one and says so.
- **Without an AI, a rewrite wrote the instruction into the document.** It now stops and changes nothing.
- Regenerating a section failed in files with Windows line ends, and in HTML the last section took the end of
  the page with it.
- An answer that was cut off looked complete. There is a warning now, and a rewrite that was cut off is
  refused.
- Answers with tabs in a code block were thrown away, `#!/bin/sh` became `# !/bin/sh`, and the offline changes
  damaged code, tables and lists.
- **Insert into editor** opened a new file instead of using the cursor. **Cancel** in the preview did not
  cancel.
- Messages say what is wrong and offer the button that repairs it.
- Long documents: a comparison of 4,000 lines needed 147 MB of memory.
- `sanitize-html`, `markdown-it` and `htmlparser2` are current, `zod` is gone, and the licences of the bundled
  software are in the package.

## [0.2.1] - 2026-08-03

Metadata-only patch release. No functional changes to generation, preview or the
provider ladder — the extension code is unchanged from 0.2.0.

### Changed

- The **Homepage** link in the Marketplace Resources panel now points at
  <https://aniketsoni.com/extensions/docforge/>, a dedicated documentation page
  for this extension.

### Added

- A **Q & A** link pointing at <https://aniketsoni.com/extensions/support/>,
  which collects the issue tracker, the `DocForge: Run Diagnostics` command and
  the security disclosure process in one place.
- A **Sponsor** link, for parity with the other extensions published under this
  publisher.

## [0.2.0] - 2026-07-28

### Added

- **DocForge: Improve Selected Text** (`Ctrl/Cmd+Alt+I`) - select text, choose one
  of 15 transforms, review a diff, then accept, reject or regenerate. Four
  transforms (prose ↔ bullets, add headings, executive summary) are
  deterministic and need no provider at all; the picker marks which is which.
- **DocForge: Regenerate Section** - rewrite one section, chosen from the
  document outline with the section under the cursor offered first. Neighbouring
  sections are preserved exactly, because the replacement is spliced at parsed
  character offsets rather than matched by string.
- **DocForge: Run Diagnostics** - generator availability plus the last
  generation's full attempt trail.
- Streaming drafts in the preview, rendered as text rather than markup because
  streamed output has not been sanitized yet.
- Copy action and a Cancel button in the preview.
- A diff before overwriting an existing file when saving.
- Grouped settings (Generation / Providers / Reporting), plus
  `docforge.requestTimeoutMs` and `docforge.pricing`.
- Token, cost and duration reporting, always labelled when estimated.

### Fixed

- Cancelling now aborts the in-flight provider request. The Language Model path
  previously created a cancellation token it never used, and the BYO-key path
  had no timeout at all, so a hung connection hung the editor indefinitely.
- Rapid regeneration could race, with the later-resolving result winning
  regardless of which the user started last. Superseded results are discarded.
- Webview messages are validated at runtime instead of being trusted on the
  strength of a TypeScript annotation.
- Provider failures report which generator failed, why, and what to do next,
  rather than surfacing a bare message.
- Dropped `retainContextWhenHidden` from the preview panel.

### Security

- Provider error bodies are redacted and truncated before being shown or logged.
- Rewritten HTML fragments pass through the same sanitizer allowlist as
  generated documents.

### Known limitations

- Eleven of the fifteen transforms require an AI provider. The four deterministic
  ones are structural rather than semantic.
- Whether streaming arrives incrementally depends on the provider: the VS Code
  Language Model API streams; the bring-your-own-key path returns in one piece.
- PDF and DOCX export, the Document Studio, workspace-aware generation, the
  prompt library and validation diagnostics are not implemented yet.

## [0.1.1] - 2026-07-18

### Changed

- Corrected publisher id to `AniketSoni` and set a unique display name
  `DocForge - Document Generator`.
- Normalized punctuation to plain hyphens; repository links point to `doc-forge`.

## [0.1.0] - 2026-07-18

### Added

- New Document from Prompt command with an input box and format picker.
- Generator picker (Auto / specific model / Built-in templates) driven by a live capability probe.
- Priority ladder: VS Code Language Model API, compatible AI extension, bring-your-own-key, and the deterministic template generator.
- Live preview webview with a strict Content-Security-Policy and theme-aware, printable styling.
- Insert-into-editor and Save-as actions, plus Regenerate.
- Provenance line showing which generator produced the document.
- Workspace Trust support: untrusted workspaces use the offline template generator only.
- BYO API key stored in VS Code SecretStorage (never written to settings).
