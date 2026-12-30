# Changelog

All notable changes to DocForge are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
- CLI: `docforge models`, and `--allow-secrets` for `create` and `rewrite`. Without
  it a script stops when the text seems to contain a credential.
- `docforge rewrite --section <name> --transform <id>` applies that transform to the
  section. The transform used to be ignored.

### Changed

- A request may take 120 seconds instead of 60 by default, because current models
  think before they write.
- `sanitize-html`, `markdown-it`, `htmlparser2` and their dependencies are
  updated. The published advisories for them concern tags DocForge never allowed.
- The value in the Content-Security-Policy comes from the cryptographic random
  generator.
- The package contains the licence texts of the software in it
  (`ThirdPartyNotices.txt`).
- When keys for both providers are set, the provider named in
  `docforge.config.json` is used. `docforge init` no longer writes a model id.
- `docforge --version` reports the version of the release; it had stayed at 0.2.0.
- `docforge doctor | head` ends quietly instead of with a stack trace.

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
