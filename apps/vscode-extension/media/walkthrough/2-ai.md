## Three ways, and one that sends nothing

| Choice | What you need | Where texts go |
| --- | --- | --- |
| A model that VS Code offers | For example a GitHub Copilot sign-in | To that service |
| Your own key for Anthropic or OpenAI | An API key of that company | To `api.anthropic.com` or `api.openai.com` |
| No AI | Nothing | Nowhere |

A key is kept in the secret storage of the editor, one for each company, and is sent to that company only. A key that belongs to somebody else is refused when you enter it.

DocForge uses a current model by itself. **DocForge: Choose Model** lists the ones your key can use.
