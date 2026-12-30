# Contributing to DocForge

Thanks for your interest in improving DocForge: a small, typed core and two thin
interfaces, a VS Code extension and a command line.

## Getting started

```bash
git clone https://github.com/aniketsoni1/doc-forge.git
cd doc-forge
npm ci
npm run verify   # version, types, lint, secrets, tests, smoke test
```

There is **no build step in development** - a path-alias monorepo (`@dfg/* →
packages/*/src`) is resolved by tsx, Vitest, and esbuild directly.

## Ground rules

- **TypeScript strict**, `noUncheckedIndexedAccess`, ESM everywhere.
- **The outline stays deterministic and fully tested.** Mock the `Generator`
  interface or the network for AI paths. No test needs a key or a connection.
- **No real keys, anywhere.** Assemble made-up ones at runtime, so that the source
  contains nothing that looks like a key.
- **A text goes to one AI.** Never hand it to a second one because the first failed.
- **Layering:** generators depend on `@dfg/core` contracts; `@dfg/render`,
  `@dfg/templates`, and `@dfg/sanitize` are pure (no I/O, no `vscode` imports);
  `@dfg/agent` is the only orchestration seam.
- **All model HTML is sanitized** before it is written or shown in a webview.
- Keep changes minimal and typed. Add or update tests for behavior changes.

## Common commands

| Command | What it does |
| --- | --- |
| `npm run verify` | Version, types, lint, secrets, unit tests, smoke test |
| `npm test` | Vitest once |
| `npm run docforge -- create "..."` | Run the CLI from source |
| `npm run build` | Bundle CLI and extension |
| `npm run package:vsix` | Build `artifacts/docforge-<version>.vsix` |
| `npm run verify:vsix` | Look into the package |
| `npm run test:vscode` | Run the package in a real VS Code (`-- --installed` uses yours) |

## Pull requests

1. Fork and branch from `main`.
2. Run `npm run verify` and make sure it is green.
3. Describe the change and link any related issue.
4. Be kind in review - see `CODE_OF_CONDUCT.md`.

By contributing you agree your contributions are licensed under Apache-2.0.
