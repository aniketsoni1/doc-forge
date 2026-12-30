# DocForge for VS Code

Write a Markdown or HTML document from a short request, improve a selection, or rewrite one section. With the AI you choose, or offline. You see every change before it is made.

![DocForge](https://raw.githubusercontent.com/aniketsoni1/doc-forge/main/assets/hero.png)

> **Did you enter an API key in version 0.2.1 or older?** Those versions could send the key of one company to the other one, when the provider setting did not match the key. [Read whether you have to replace your key](https://github.com/aniketsoni1/doc-forge/blob/main/docs/advisories/api-key-sent-to-other-provider.md). It takes a minute.

## What you can do

**New Document from Prompt** (`Ctrl+Alt+D`). Describe the document, choose Markdown or HTML, look at the preview, then insert, copy or save it. Saving over an existing file shows a comparison first.

**Improve Selected Text** (`Ctrl+Alt+R`). Fifteen changes, from *Fix Grammar* to *Translate*. Four of them work offline: bullets, prose, headings, summary.

**Regenerate Section**. Pick a heading, and only that section is rewritten. The other sections stay byte for byte, and its subsections stay too, unless you choose otherwise.

For both edits you see what would change, with a warning when a code block, a table or a link is gone. Nothing is written before you press **Apply**.

To protect a part that you wrote by hand, put marks around it. The AI neither changes it nor sees it:

```markdown
<!-- docforge:keep -->
| Port | Service |
| ---- | ------- |
| 5432 | db      |
<!-- /docforge:keep -->
```

## Choose an AI, or none

Run **DocForge: Set Up AI**.

| Choice | What you need | Where texts go |
| --- | --- | --- |
| A model that VS Code offers | For example a GitHub Copilot sign-in | To that service |
| Your own key | An API key of Anthropic or OpenAI | To `api.anthropic.com` or `api.openai.com` |
| No AI | Nothing | Nowhere |

Without an AI, DocForge builds an outline: the headings, what you said, and a **TODO** with a question for everything else. It does not make up commands, licences or claims. There are outlines for a README, a blog post, a report, a landing page, a changelog, a letter, a runbook, an API reference and other documents.

## What leaves your computer

- **New Document:** your request.
- **Improve Selected Text:** the selected text.
- **Regenerate Section:** the text of that section, its heading and the headings above it. Never the whole file.

Each of them goes to **one** AI. When it fails, no other AI gets the text. DocForge asks before it sends something that looks like a key, a token or a password, or a very long text. The check is a safety net and not a guarantee, so have a look yourself.

API keys are kept in the secret storage of VS Code, one for each company. A key goes to its own company only, and one that belongs to somebody else is refused. It is never written to settings, logs or messages.

Projects cannot choose the company or switch AI on for you. They can switch it off, with `"docforge.enableAi": false` in their settings. In untrusted projects DocForge always works offline. Pictures from the internet are not loaded in the preview before you allow it. There is no telemetry.

More in [PRIVACY.md](https://github.com/aniketsoni1/doc-forge/blob/main/PRIVACY.md) and [SECURITY.md](https://github.com/aniketsoni1/doc-forge/blob/main/SECURITY.md).

## Commands

| Command | What it does |
| --- | --- |
| `DocForge: New Document from Prompt` | Write a document (`Ctrl+Alt+D`) |
| `DocForge: Improve Selected Text` | Change the selection (`Ctrl+Alt+R`) |
| `DocForge: Regenerate Section` | Rewrite one section |
| `DocForge: Set Up AI` | Choose where texts may go |
| `DocForge: Set API Key` | Store a key for Anthropic or OpenAI |
| `DocForge: Choose Model` | Pick one your key can use, or go back to automatic |
| `DocForge: Clear API Key` | Delete stored keys from this computer |
| `DocForge: Run Diagnostics` | What is set up, and why the last request failed |

## Settings

| Setting | Meaning |
| --- | --- |
| `docforge.enableAi` | Off: no text goes to an AI. Off always wins |
| `docforge.aiSource` | `ask`, `editor` or `apiKey` (user settings only) |
| `docforge.provider` | The company your own key is for (user settings only) |
| `docforge.model` | Empty: a current model of that company |
| `docforge.defaultFormat`, `docforge.tone`, `docforge.length` | What new documents look like |
| `docforge.requestTimeoutMs` | Stop a request with your own key after this time |
| `docforge.pricing` | Your own prices for the cost estimate |

Costs and tokens are estimates, never a bill.

## Good to know

- With your own key, requests cost money at Anthropic or OpenAI.
- An AI can be wrong. Read a document before you publish it.
- The offline changes work on the structure of a text, not on its meaning.
- PDF and Word are not supported.
- The answer of a model of VS Code appears while it is written. With your own key it appears in one piece.

## Help

[Troubleshooting](https://github.com/aniketsoni1/doc-forge/blob/main/docs/TROUBLESHOOTING.md) · [Upgrading and going back](https://github.com/aniketsoni1/doc-forge/blob/main/docs/UPGRADING.md) · [Report a problem](https://github.com/aniketsoni1/doc-forge/issues)

Apache-2.0
