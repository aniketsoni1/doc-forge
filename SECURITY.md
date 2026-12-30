# Security

## Supported versions

The newest release gets security fixes. Version 0.2.1 and older should not be used with an own
API key: see the advisory below.

## Report a problem

Please do not open a public issue. Use the
[private report](https://github.com/aniketsoni1/doc-forge/security/advisories/new) of this
repository. You get an answer within a few days.

## Advisories

| Fixed in | What | Do you have to act? |
| --- | --- | --- |
| 0.3.0 | [An API key could be sent to the other provider](docs/advisories/api-key-sent-to-other-provider.md) | If the provider ever did not match your key: replace the key |

## What DocForge protects, and how

**Your API keys.** One for each company, in the secret storage of VS Code or in an environment
variable. A key is compared with the company before it is stored and before it is sent. The
addresses are fixed in the code, requests do not follow redirects, and keys are removed from
errors, messages and the log. Projects cannot choose the company.

**Your texts.** A text goes to one AI, and only after DocForge has looked for credentials in it. Off
wins: when the user, the project or the missing trust says no, nothing is sent. The setting is read
again before each request.

**Your documents.** An answer of an AI is not trusted. HTML goes through a list of allowed tags and
attributes; scripts, event handlers and unsafe addresses are removed. The preview has a strict
Content-Security-Policy and no access to files. You see every change before it is made, and a
change is not applied when the document was edited in the meantime.

**Your computer.** The extension runs no other program and starts no other extension. It writes a
file only where you say so.

What each request contains is in [PRIVACY.md](PRIVACY.md).

## What it cannot do

- The search for credentials knows common forms. It does not find every secret, and it does not
  look for personal data.
- A document can contain instructions for an AI ("ignore the above and ..."). DocForge sends such a
  text as data and shows you the result before it is used, but it cannot stop an AI from being
  misled. Read the result.
- What Anthropic, OpenAI or the provider of a VS Code model do with a text is up to their terms.

## How it is checked

Every pull request runs the tests, a search for credentials in the source, an audit of the
packages that ship with the extension, and the finished package in VS Code. Releases are started
by hand: see [docs/RELEASE.md](docs/RELEASE.md).
