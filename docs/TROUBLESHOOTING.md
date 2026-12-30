# Troubleshooting

**`docforge` uses templates even though I have Copilot / a key.**
Run `docforge doctor`. The CLI only has the BYO-key and template generators (the
LM API and extension paths are editor-only). Set `ANTHROPIC_API_KEY` or
`OPENAI_API_KEY`, or use the VS Code extension for Copilot via the LM API.

**The extension always uses the offline generator.**
Check Workspace Trust (untrusted workspaces are template-only), `docforge.enableAi`,
and that a model is available (`vscode.lm`) or an API key is set via
**DocForge: Set API Key**. The preview's provenance line shows which path ran.

**"Anthropic API error 404: model: …" or "model not found".**
Providers switch old models off. Run **DocForge: Choose Model** and pick another one or
*Automatic*; on the command line run `docforge models`, then use `--model`. Up to version
0.2.1 the default itself was a model that no longer exists, so updating fixes it.

**"The configured key is for Anthropic, but the provider is OpenAI."**
Each provider has its own key. Run **DocForge: Set API Key** and choose the provider the key
is for, or change `docforge.provider`. DocForge did not send the key.

**The text was cut off at the output limit.**
The model stopped before it was finished. Ask for a shorter document, or regenerate one section
at a time. A rewrite that was cut off is never offered, because accepting it would delete text.

**DocForge says my text seems to contain a credential, but it does not.**
The check looks for the shape of keys, tokens and passwords, so an example can trigger it. Choose
**Send Anyway**, or pass `--allow-secrets` on the command line.

**HTML output lost some tags.**
That is the sanitizer doing its job - scripts, inline handlers, and unsafe URLs
are removed. A "Some unsafe HTML was removed" warning is expected for model HTML.

**`npm run lint` seems slow.**
Lint targets explicit globs (`packages/**/*.ts`, `apps/**/*.ts`,
`scripts/**/*.mjs`). Run a subset, e.g. `npx eslint packages/core/src`.

**VSIX packaging fails.**
Use Node 20+ and run `npm run build:ext` first. `npm run verify:vsix` lists the
packaged contents and the failing check.
