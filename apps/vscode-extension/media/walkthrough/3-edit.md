## Two commands for documents you already have

**Improve Selected Text** offers fifteen changes, from *Fix Grammar* to *Translate*. Four of them work offline.

**Regenerate Section** shows the headings of the document. The other sections stay exactly as they are, and so do the subsections, unless you choose otherwise.

You see the change first, with a warning when a code block, a table or a link is gone. Nothing is written before you press **Apply**.

To protect a part that you wrote by hand, put marks around it:

```markdown
<!-- docforge:keep -->
| Port | Service |
| ---- | ------- |
| 5432 | db      |
<!-- /docforge:keep -->
```

The AI neither changes such a part nor sees it.
