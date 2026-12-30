<p align="center">
  <img src="assets/hero.png" alt="DocForge - a short request in, Markdown or HTML out" width="820" />
</p>

<p align="center">
  <a href="https://github.com/aniketsoni1/doc-forge/actions/workflows/ci.yml"><img src="https://github.com/aniketsoni1/doc-forge/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License: Apache-2.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D20-3c873a.svg" alt="Node 20 or newer" />
</p>

# DocForge

Write a Markdown or HTML document from a short request, improve a selection, or rewrite one section.
With the AI you choose, or offline. As a **VS Code extension** and on the **command line**.

> **Did you enter an API key in version 0.2.1 or older?**
> [Read whether you have to replace it](docs/advisories/api-key-sent-to-other-provider.md).

- **One AI, the one you chose.** A model of VS Code such as GitHub Copilot, your own key for Anthropic or
  OpenAI, or none. When it fails, no other AI gets your text.
- **Works offline.** Without an AI you get an outline: headings, what you said, and a **TODO** with a
  question for everything else. It does not make up commands, licences or claims.
- **Nothing changes behind your back.** You see every change first. Regenerating a section leaves the rest
  of the file as it is, byte for byte, and marked parts are neither changed nor sent.
- **Careful with secrets.** Each key goes to its own company only. DocForge asks before it sends a text
  that looks as if it contained a credential. No telemetry.

## VS Code extension

Install [DocForge from the Marketplace](https://marketplace.visualstudio.com/items?itemName=AniketSoni.docforge-vscode),
then run **DocForge: New Document from Prompt** (`Ctrl+Alt+D`). *Help > Welcome* has a short tour.

All commands and settings: [the page of the extension](apps/vscode-extension/README.md).

## Command line

The command line runs from this repository. The package called `docforge` on npm is a different project.

```bash
git clone https://github.com/aniketsoni1/doc-forge.git
cd doc-forge
npm ci
npm run build:cli
node dist/cli/index.cjs --help        # called "docforge" below
```

```bash
# An outline, offline
docforge create "README for a CLI tool called Acme with features: fast, tiny, typed" --no-ai

# A finished HTML page
docforge create "Report on the test results" --format html --output report

# With your own key
export ANTHROPIC_API_KEY=...          # or OPENAI_API_KEY
docforge create "Runbook for the nightly import"
docforge models                       # the models this key can use
docforge doctor                       # what is set up
```

Change a document you already have:

```bash
docforge outline README.md
docforge transforms                                           # shows which ones work offline
docforge rewrite notes.md --transform to-bullets --no-ai
docforge rewrite README.md --section installation --instruction "add a Windows example" --write
```

`rewrite` shows what would change. It writes only with `--write`, and asks again; without a terminal it
also needs `--force`. `--section` leaves the subsections alone unless you add `--with-subsections`.

A text that looks as if it contained a credential is not sent without a question. In a script DocForge
stops instead, unless you pass `--allow-secrets`.

### Environment variables

| Variable | Meaning |
| --- | --- |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | Your own key. Each goes to its own company only |
| `DOCFORGE_API_KEY` | A key only for DocForge. It goes to `DOCFORGE_PROVIDER`, and is refused when it belongs to somebody else |
| `DOCFORGE_PROVIDER` | `anthropic` or `openai` |
| `DOCFORGE_MODEL` | A model; without it DocForge uses a current one |
| `DOCFORGE_AI` | `off`: never use an AI. `on`: also where a project says no |
| `DOCFORGE_FORMAT`, `DOCFORGE_TIMEOUT_MS` | `md` or `html`; the time limit of a request |

### Settings of a project

`docforge init` writes `docforge.config.json`:

```json
{
  "defaultFormat": "md",
  "defaultTone": "neutral",
  "defaultLength": "medium",
  "aiEnabled": true,
  "provider": "anthropic",
  "model": "",
  "requestTimeoutMs": 120000
}
```

The order is: built-in values, this file, environment, flags. Two exceptions: `"aiEnabled": false` wins
over a key in the environment, and when keys for both companies are set, the file decides which one is
used. An empty `model` means a current one. Do not put a key into this file; DocForge ignores it there and
tells you.

## Protect a part of a document

```markdown
<!-- docforge:keep -->
| Port | Service |
| ---- | ------- |
| 5432 | db      |
<!-- /docforge:keep -->
```

An AI neither changes such a part nor sees it. This works in the extension and on the command line.

## Privacy and security

What is sent, where, and when you are asked: [PRIVACY.md](PRIVACY.md). How keys, texts and documents are
protected, and what DocForge cannot do: [SECURITY.md](SECURITY.md).

## Limits

- An AI can be wrong. Read a document before you publish it.
- The offline changes work on the structure of a text and not on its meaning.
- Tokens and costs are estimates, never a bill.
- PDF and Word are not supported.
- With your own key, the answer appears in one piece and not while it is written.

## How it works

![What happens with a request](assets/workflow.png)

One TypeScript core, two thin interfaces: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Genuine output of
the offline path is in [`samples/`](samples).

```bash
npm ci
npm run verify                        # types, lint, secrets, tests, smoke test
npm run build && npm run package:vsix && npm run verify:vsix
npm run test:vscode                   # the finished package in a real VS Code
```

[Contributing](CONTRIBUTING.md) · [Upgrading and going back](docs/UPGRADING.md) ·
[Troubleshooting](docs/TROUBLESHOOTING.md) · [Changelog](CHANGELOG.md) · [Releasing](docs/RELEASE.md)

## License

[Apache-2.0](LICENSE)
