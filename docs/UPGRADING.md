# Upgrading to 0.3.0, and going back

## Before you update

If you entered an API key in version 0.2.1 or older, first read
[whether you have to replace it](advisories/api-key-sent-to-other-provider.md).

## Update

VS Code updates extensions by itself. To do it now: *Extensions* > DocForge > *Update*.

From a file: *Extensions* > `...` > *Install from VSIX...*, or

```bash
code --install-extension docforge-0.3.0.vsix
```

## What changes for you

| 0.2.1 | 0.3.0 |
| --- | --- |
| One API key for both companies | One for each. An `sk-ant-...` or `sk-proj-...` key is moved to its company. Any other key is not used until you say whose it is; DocForge asks once |
| `docforge.provider` could be set by a project | Only your user settings count. If you had it in `.vscode/settings.json`, set it in your user settings |
| `docforge.model` was `claude-3-5-sonnet-latest`, a model that no longer exists | Empty, which means a current model. If you had set a model yourself, it stays; **DocForge: Choose Model** shows which ones work |
| When one AI failed, the next one got your text | One AI, the one you chose. New setting `docforge.aiSource` |
| Offline documents contained sentences and commands nobody had asked for | An outline with **TODO** marks |
| Regenerate Section rewrote the subsections too | They stay, unless you choose otherwise |
| `Ctrl+Alt+D` and `Ctrl+Alt+I`, with `Cmd` on macOS | `Ctrl+Alt+D` and `Ctrl+Alt+R` on every system. On macOS the old ones hide the Dock and open the chat of VS Code |
| `docforge.requestTimeoutMs` 60000 | 120000, because current models think before they write |

Command line: `"aiEnabled": false` in the project file now wins over a key in the environment.
`DOCFORGE_AI=on` or `DOCFORGE_AI=off` in your own environment decides for you.

Your documents are not touched by the update.

## Go back

1. *Extensions* > DocForge > the arrow next to *Uninstall* > *Install Specific Version...* > 0.2.1.
2. Switch off *Auto Update* for DocForge, otherwise VS Code updates it again.

Version 0.2.1 does not know the new places of the keys, so it asks for a key again. **It is better not
to give it one**: it has the problem that 0.3.0 repairs. The offline templates and the models of
VS Code work without a key, but set `docforge.model` only if you must use one.
