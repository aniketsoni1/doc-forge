# API key could be sent to the other provider (fixed in 0.3.0)

| | |
| --- | --- |
| Affected | DocForge for VS Code 0.1.0 to 0.2.1; the command line of the same versions |
| Fixed in | 0.3.0 |
| Severity | Moderate (our own assessment) |
| Weakness | CWE-201, sensitive information in sent data |
| Misuse | None known. DocForge has no telemetry, so we cannot see who was affected |

## What happened

DocForge can use your own API key for Anthropic or for OpenAI. Up to version 0.2.1 it stored
**one** key and sent it to whichever provider was selected at that moment. It did not ask which
company the key was for, and it did not notice when key and provider did not match.

The key then went over an encrypted connection to the real server of the *other* company, which
refused it. It was not published, and it did not appear in settings, logs or messages. But a
company received a credential that was not meant for it, and a credential that somebody else has
seen should be replaced.

The text of the request was sent along with the key.

## Do you have to do something?

| Your situation in 0.2.1 or older | What to do |
| --- | --- |
| You never entered an API key | Nothing |
| You entered an **Anthropic** key and never changed the provider, and no project changed it for you | Nothing |
| You entered an **OpenAI** key and changed `docforge.provider` to `openai` **before** the first request | Nothing |
| You entered an **OpenAI** key and made a request while the provider was still `anthropic`, which was the default | Replace the OpenAI key |
| You changed `docforge.provider` later without entering another key | Replace the key |
| You opened a trusted project whose settings contain `docforge.provider` | Replace the key |
| Command line: `DOCFORGE_PROVIDER` named another company than the key in use. That includes `openai` while both `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` were set, because the Anthropic key came first | Replace that key |
| Command line: `DOCFORGE_API_KEY` held an OpenAI key and `DOCFORGE_PROVIDER` was not `openai` | Replace the OpenAI key |
| You are not sure | Replace the key. It takes two minutes |

## How to replace a key

1. Delete the old key on the page of the company:
   Anthropic: <https://platform.claude.com/keys/api-keys>,
   OpenAI: <https://platform.openai.com/settings/organization/api-keys>.
2. Create a new one there.
3. Update DocForge to 0.3.0 or newer.
4. Run **DocForge: Set API Key**, choose the company, and enter the new key.

**DocForge: Clear API Key** deletes a key from your computer. Only the page of the company makes
it useless for everybody.

## What 0.3.0 does differently

- One key for each company, and each is sent to the address of that company only. The addresses
  are fixed, and redirects are not followed.
- The key is compared with the company before it is stored and before it is sent.
- A key from an older version is moved to the company it names, and DocForge tells you once whether
  you may have to replace it. When the key does not name a company, it is **not used** until you say
  whose it is.
- Projects can no longer choose the company.
- On the command line each company has its own variable, and `DOCFORGE_API_KEY` is refused when it
  belongs to somebody else.

## If you cannot update

Do not use your own key: set `"docforge.enableAi": false`, or run **DocForge: Clear API Key**.
Models of VS Code and the offline templates are not affected.

## Timeline

- July 18, 2026: 0.1.0, first affected version.
- December 2026: found during a review by the maintainer, and fixed.
