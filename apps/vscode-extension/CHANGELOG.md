# Changelog

All notable changes to the DocForge VS Code extension are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - Unreleased

### Fixed

- **An API key could be sent to the wrong company.** One stored key was used for
  both providers, so after switching `docforge.provider` to `openai` an Anthropic
  key went to `api.openai.com`; the CLI did the same when both environment
  variables were set. Keys are now separate, and a key that names another
  provider is refused. If you ever switched provider without entering a new key,
  replace the old key.
- **The default models did not work any more.** `claude-3-5-sonnet-latest` was
  retired by Anthropic on October 28, 2025, and the same id was sent to OpenAI as
  well. The defaults are now `claude-sonnet-5-6` and `gpt-6-luna`
  (`gpt-4o-mini` will be switched off by OpenAI on January 14, 2027). When a
  default is retired in the future, DocForge asks the provider for a current model
  of the same family and says so.
- **Rewriting without an AI wrote the instruction into the document.** Improve
  Selected Text, Regenerate Section and `docforge rewrite` fell back to the
  template generator, which answered with a document made out of the prompt. They
  now stop with an explanation and change nothing.
- Rewrite instructions are sent as they are. They used to be wrapped in "produce a
  Markdown document", which contradicted instructions such as "correct only the
  grammar".
- An answer that was cut off at the output limit looked complete. Documents now
  carry a warning, a cut-off rewrite is refused, and the limit is 16,000 tokens
  instead of 2,048, because current models use part of it for thinking.
- `docforge.enableAi: false` was ignored by **Regenerate** in the preview.
- **Cancel** in the preview did not cancel: the request went on and its result
  replaced the document.
- **Insert into editor** always opened a new file, because the preview has the
  focus. It now inserts at the cursor of the editor you came from.
- The default format was offered second, so pressing Enter did not use it.
- A failed request says what is wrong: an empty account is no longer reported as a
  rate limit, and a prompt that is too long no longer as an invalid answer.
- Offline transforms damaged structured text: *Add Headings* wrote headings into
  code blocks, *Convert to Bullet Points* turned headings and code into bullets,
  *Convert Bullets to Prose* deleted the text around a list, and tidying changed
  `node ./build.js` to `node./build.js`. They now change prose and lists only.

### Added

- **DocForge: Choose Model** lists the models your key can use, with the date on
  which old ones will be switched off. `docforge.model` can stay empty.
- The generator picker offers every chat model of the editor, not only the first.
- A question before text that seems to contain a key, a token or a password is
  sent to a provider.
- Buttons for the fix (*Set API Key*, *Choose Model*) when a key or a model is the
  problem, and warnings about the text in the preview.

### Changed

- A request may take 120 seconds instead of 60 by default, because current models
  think before they write.
- `sanitize-html`, `markdown-it`, `htmlparser2` and their dependencies are
  updated. The published advisories for them concern tags DocForge never allowed.
- The value in the Content-Security-Policy comes from the cryptographic random
  generator.
- The package contains the licence texts of the software in it
  (`ThirdPartyNotices.txt`).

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
