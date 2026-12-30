# Privacy

DocForge has no server, no account and no telemetry. Nobody but you and the AI you
choose gets your texts, and the author of DocForge gets nothing.

## What is sent, and where

| You do | What is sent |
| --- | --- |
| New document | Your request, the format, the tone and the length |
| Improve a selection | The selected text and the instruction |
| Regenerate a section | The text of the section, its heading, the headings above it, and your instruction |
| Set or check a key, choose a model | A request for the list of models, without any text |
| Anything without an AI | Nothing |

Never sent: the rest of the file, other files, file names, the project, or parts between
`<!-- docforge:keep -->` and `<!-- /docforge:keep -->`.

A text goes to one of these places, and to one only:

- **A model of VS Code** (for example GitHub Copilot). VS Code passes the text on. The
  terms of that service apply.
- **Anthropic**, `https://api.anthropic.com`, with your own key.
- **OpenAI**, `https://api.openai.com`, with your own key.
- **Another extension** (Claude Code or Continue), but only if it is running and offers an
  interface made for this purpose.

The addresses are fixed in the code. There is no setting for another one, and DocForge does
not follow a redirect to a different address.

When the chosen AI fails, no other AI gets the text. In VS Code a new document then becomes an
offline outline, and an edit stops without changing anything.

## You are asked first

- when a text looks as if it contained a key, a token, a password or a connection string;
- in VS Code also when a text is very long, and when more than one AI is available and you have
  not decided on one.

The command line prints where it sends a text. In a script it cannot ask, so it stops when a text
looks as if it contained a credential, unless `--allow-secrets` is given.

The search for credentials is a safety net and not a guarantee. It cannot know every kind of
secret, and it does not look for personal data.

## API keys

- **Extension:** in the secret storage of VS Code, which encrypts them with the help of the
  operating system. One key for each company.
- **Command line:** only from environment variables. Nothing is stored.
- A key is sent only to the company it belongs to. A key that names another company, an
  administrator key, or a key with characters that do not belong into one is refused.
- Keys are never written to settings, to `docforge.config.json`, to the log or into messages.
  If a key is found in the settings file of a project, DocForge says so, does not use it, and does
  not repeat it.
- **DocForge: Clear API Key** deletes keys from this computer. To make a key useless for
  everybody, delete it on the page of the provider.

## The log

**DocForge** in the *Output* panel notes which AI was used, how long it took and what failed.
It never contains your texts, and every line is searched for credentials before it is written.
It stays on your computer.

## The preview

Pictures from the internet are not loaded before you press **Load**, because loading one tells
its server that and when the page was opened. Scripts in a generated document are removed.
