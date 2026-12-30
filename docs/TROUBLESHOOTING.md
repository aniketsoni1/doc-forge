# Troubleshooting

**DocForge: Run Diagnostics** (command line: `docforge doctor`) shows what is set up and why the last
request failed. It contains no key and no text, so you can paste it into an issue.

**It always writes an outline and never uses an AI.**
Run **DocForge: Set Up AI**. An AI is not used when the project is not trusted, when
`"docforge.enableAi": false` is in your settings or in those of the project, or when neither a model of
VS Code nor a key is there. GitHub Copilot and similar models appear after you have signed in to them.

**"DocForge has an API key from an older version that does not say which provider it is for."**
Version 0.2.1 kept one key for both companies. Say whose it is, or delete it. If the provider was ever
changed, replace the key: [why](advisories/api-key-sent-to-other-provider.md).

**"This looks like a key for Anthropic, not for OpenAI", or something similar.**
Each company has its own key. Run **DocForge: Set API Key** and choose the right company. The key was not
sent.

**The key is refused (401).**
Copy it again, without spaces. **Set API Key > Check Key** asks the company whether it works, without
sending a text. An administrator key cannot write texts.

**"not scoped to a workspace" from Anthropic.**
The key belongs to the whole organization. Create one for a workspace.

**The model does not exist (404).**
Companies switch old models off. Run **DocForge: Choose Model** (`docforge models`) and choose *Automatic*
or one from the list. Version 0.2.1 used a model that no longer exists; updating repairs it.

**The answer was cut off.**
The model stopped at its limit. Ask for a shorter document, or rewrite one section at a time. A rewrite
that was cut off is not offered, because accepting it would delete text.

**It says that my text seems to contain a credential, but it does not.**
It looks for the form of keys, tokens and passwords, so an example can look like one. Choose *Send
Anyway*, or pass `--allow-secrets`.

**HTML lost something.**
Scripts, event handlers, frames, forms and unsafe addresses are removed, and the preview says what it was.

**A picture is missing in the preview.**
Pictures from the internet are loaded when you press **Load**.

**A request hangs behind a proxy.**
In current versions of VS Code the extension uses the proxy settings of the editor (`http.proxy`). The
command line has no proxy setting.

**Packaging or testing the extension fails.**
Use Node 22 or newer for `npm run test:vscode`. `npm run verify:vsix` names the file that is wrong.
