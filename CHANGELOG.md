# Changelog

All notable changes to DocForge are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0]

### Security

- **An API key could be sent to the other provider.** There was one key for both, and it went to whichever
  was selected: an Anthropic key to OpenAI, or the other way round. Keys are now separate, compared with
  the company before they are stored and before they are sent, and an old key that does not say whose it is
  is not used until you decide. **[Read whether you have to replace your key.](docs/advisories/api-key-sent-to-other-provider.md)**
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
- Command line: `docforge models`, `rewrite --with-subsections`, `--allow-secrets`, `DOCFORGE_AI=on|off`. DocForge
  prints where it sends a text; in a script it stops when the text looks as if it contained a credential.
- `npm run test:vscode` runs the finished package in a real VS Code.

### Changed

- **The offline result is an outline.** It used to claim things nobody had said, such as `npm install`,
  Apache-2.0 or "works offline". Now it contains what your request says, and a **TODO** with a question for
  the rest.
- The shortcuts are `Ctrl+Alt+D` and `Ctrl+Alt+R` on every system. On macOS the old ones hid the Dock and
  opened the chat of VS Code.
- An empty `docforge.model` means a current model. A request may take 120 seconds, because current models
  think first.
- DocForge starts in less than half the time, and does nothing until you use it.
- Command line: `"aiEnabled": false` in `docforge.config.json` wins over a key in the environment. A template that
  does not exist is an error.
- **Nothing is published by a push any more.** The *Release* workflow has to be started by hand.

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
- Command line: `rewrite --section` ignored `--transform`, `--version` reported 0.2.0, and `doctor | head`
  ended with a stack trace.
- Long documents: a comparison of 4,000 lines needed 147 MB of memory.
- `sanitize-html`, `markdown-it` and `htmlparser2` are current, `zod` is gone, and the licences of the bundled
  software are in the package.

## [0.2.1] - 2026-08-03

Metadata-only patch release. No functional changes to generation, preview or
the provider ladder — the extension code is unchanged from 0.2.0.

### Changed

- `homepage` now points at <https://aniketsoni.com/extensions/docforge/>,
  a dedicated documentation page, rather than the GitHub README anchor.

### Added

- `qna` pointing at <https://aniketsoni.com/extensions/support/>, which
  collects the issue tracker, the `DocForge: Run Diagnostics` command and the
  security disclosure process in one place.
- `sponsor` link, for parity with the other extensions published under this
  publisher.
- Marketplace publishing in CI now prefers Entra ID workload identity
  federation (`vsce publish --azure-credential`) over a Personal Access
  Token. Global Azure DevOps PATs are retired on 2026-12-01; the PAT path
  remains as a fallback until then and emits a build warning.

## [0.2.0] - 2026-07-28

Phases 1 and 2 of the plan in [`docs/PLAN.md`](docs/PLAN.md): stabilisation, then
editing workflows.

**This is not the v2 release.** Phases 3-6 - Document Studio, workspace-aware
generation, the prompt and template library, PDF/DOCX export, validation and
generation history - are not implemented. The version stays in the 0.x line
rather than claiming a completeness the code does not have.

### Phase 2 - Editing workflows

Added

- `@dfg/document-model`: Markdown and HTML parsed into a section tree with exact
  character offsets. Correctly ignores `#` inside fenced and indented code
  blocks, handles setext headings and YAML front matter, and finds HTML headings
  with a real tokenizer so comments, scripts and attribute values cannot produce
  phantom sections.
- `@dfg/transforms`: 15 selection operations. Four - prose to bullets, bullets to
  prose, add headings, executive summary - are deterministic and run with no
  provider, no key and no network.
- `@dfg/diff`: the CLI's line differ promoted to a shared package, with hunk
  collapsing and no colour coupling, so the extension renders the same
  comparison.
- **DocForge: Improve Selected Text** (`Ctrl/Cmd+Alt+I`) and **DocForge:
  Regenerate Section**, both with diff review offering accept, reject or
  regenerate, and both cancellable.
- Streaming drafts in the preview, rendered as text rather than markup.
- CLI: `docforge rewrite`, `docforge transforms`, `docforge outline`.

Notes

- Section replacement splices at parsed offsets, so neighbouring sections are
  preserved byte for byte. There is a test asserting exactly that for every
  section of a document containing the awkward constructs.
- Rewritten HTML fragments pass through the same sanitizer allowlist as
  generated documents.
- An edit is abandoned if the document changed while the preview was open.

### Phase 1 - Stabilisation

Phase 1 of the improvement plan in [`docs/PLAN.md`](docs/PLAN.md).
No breaking changes to existing behaviour; `Generator.generate` gained an optional
second parameter, so existing implementations continue to compile.

### Added

- `ProviderError` with a closed code set (`auth`, `rate_limit`, `network`,
  `unsupported_model`, `context_too_large`, `invalid_response`, `cancelled`,
  `unavailable`, `content_rejected`, `unknown`), each carrying a recovery hint and
  a retryability flag.
- Credential redaction (`redactSecrets`, `redactKnownSecret`, `containsSecret`),
  applied automatically to every `ProviderError` message.
- `GenerationAttempt` records: the ladder now reports every generator it tried,
  with status, timing, validation issues, repair outcome, and fallback reason.
- Cancellation throughout the pipeline via an optional `AbortSignal` on
  `Generator.generate`, bridged to VS Code's `CancellationToken` in the extension
  and to `fetch` in the BYO-key generator, plus an independent request timeout.
- `GeneratorFeatures` capability advertisement (streaming, cancellation, cost
  reporting, system prompts, model discovery, offline, max context).
- Token, cost, and duration reporting, with an overridable price table and
  explicit estimated-vs-measured labelling.
- `DocForge: Run Diagnostics` command and a DocForge output channel.
- Copy action, cancel button, busy states, and a diff-before-overwrite prompt in
  the preview.
- Grouped extension settings (Generation / Providers / Reporting) plus
  `docforge.requestTimeoutMs` and `docforge.pricing`.
- `docs/AUDIT.md` and `docs/PLAN.md`.

### Fixed

- `docforge.config.json` is now actually read. `docforge init` previously wrote a
  file that nothing consumed.
- `config.aiEnabled` is now honoured by the CLI instead of being inert.
- Provider error bodies are redacted and truncated before being surfaced, rather
  than interpolated verbatim into an error message.
- Rapid regeneration can no longer race: a superseded result is discarded instead
  of overwriting newer output.
- Webview messages are validated at runtime against a shared schema instead of
  being trusted on the strength of a TypeScript annotation alone.
- `estimateTokens` / `estimateCostUsd` were dead code; they are now wired through.
- Cancelling now stops the ladder rather than silently falling back to templates.
- Dropped `retainContextWhenHidden` from the preview panel.

### Changed

- Test suite grown from 70 to 200+ tests, including the first coverage of the
  VS Code extension app.
- README and `docs/ARCHITECTURE.md` corrected where they overstated or misnamed
  what was implemented.

## [0.1.1] - 2026-07-18

### Changed

- Normalized punctuation to plain hyphens across docs, source, and diagrams.
- Aligned all repository links to the `doc-forge` GitHub repo.
- Committed `package-lock.json` so CI (`npm ci`, dependency caching) is reproducible.

### Fixed

- VS Code Marketplace publisher id (`AniketSoni`) and a unique display name
  (`DocForge - Document Generator`).

## [0.1.0] - 2026-07-18

### Added

- `@dfg/core` domain model: `DocSpec`, `DocResult`, `Capability`, the `Generator`
  interface, Zod schemas, and a `ToolDescriptor` permission model.
- Pure libraries `@dfg/render` (markdown-it + themed/printable HTML scaffold +
  front-matter + preview model), `@dfg/templates` (six deterministic presets +
  prompt heuristics), and `@dfg/sanitize` (allowlist HTML sanitizer + Markdown
  normalize/lint).
- `generator-template` (deterministic, offline) and `generator-byok`
  (Anthropic/OpenAI, key-gated, injectable fetch).
- `@dfg/agent`: priority ladder with capability probe, validation, one bounded
  repair pass, graceful fall-through to templates, finalize/sanitize/preview, and
  provenance.
- CLI (`docforge`) with `create`, `init`, `doctor`, `configure`; `--no-ai`,
  `--format`, `--template`, `--tone`, `--length`, `--output`, `--non-interactive`,
  diff + approval before overwrite.
- VS Code extension: New Document from Prompt, generator picker, strict-CSP live
  preview, Insert/Save/Regenerate, editor-only LM API + extension generators,
  SecretStorage key handling, Workspace Trust support.
- Reproducible VSIX packaging + a dependency-free VSIX content auditor, a headless
  pipeline smoke test, branding assets, diagrams, and CI/release workflows.
