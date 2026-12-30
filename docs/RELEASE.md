# Releasing DocForge

Nothing in this repository publishes by itself. Pushing a branch, merging a pull request or pushing a
tag starts tests at most. A release happens when somebody uploads the package, or starts the *Release*
workflow by hand. A test in `packages/testing/src/release.test.ts` keeps it that way.

## 1. Prepare

- [ ] The same version in `package.json`, `apps/vscode-extension/package.json` and
      `apps/cli/src/version.ts`. Which number: a repair raises the last one, a new feature or a changed
      default the middle one.
- [ ] A section for it in `CHANGELOG.md` and in `apps/vscode-extension/CHANGELOG.md`.
- [ ] The default models in `packages/core/src/models.ts` are still offered: compare with the pages of
      [Anthropic](https://platform.claude.com/docs/en/about-claude/model-deprecations) and
      [OpenAI](https://developers.openai.com/api/docs/deprecations).
- [ ] `npm ci && npm run verify`
- [ ] `npm run build:ext && npm run package:vsix && npm run verify:vsix`

`artifacts/` now contains the package and its SHA-256. Keep exactly this file: what you test is what you
publish.

## 2. Test the package

- [ ] `npm run test:vscode -- --installed` runs it in the VS Code of this computer, with settings of its own.
- [ ] `npm run test:vscode -- --version 1.90.0` runs it in the oldest supported version.
- [ ] Look at it yourself in a separate profile:
      `code --profile docforge-test --install-extension artifacts/docforge-<version>.vsix`, then
  - [ ] *Help > Welcome > Get started with DocForge*: four steps, no broken page
  - [ ] a new document without an AI, inserted at the cursor
  - [ ] **Regenerate Section** in a document with subsections: only the chosen section changes, and one
        *Undo* brings it back
  - [ ] with a key made for this test: *Set API Key* > *Check Key*, a document, *Choose Model*; then
        delete that key on the page of the provider
  - [ ] *Output > DocForge* contains neither your text nor the key

## 3. Merge

- [ ] Open a pull request to `main`, wait for all checks, merge.
- [ ] Do not create a tag. The GitHub Release does that in step 5.

## 4. Publish

**By hand (recommended).** No token is needed, and it is the file you tested.

1. Sign in at <https://marketplace.visualstudio.com/manage>.
2. DocForge > `...` > *Update*, choose `docforge-<version>.vsix`, *Upload*.
3. Wait until the version column shows the new version. The check takes a few minutes.

**With the workflow.** *Actions > Release > Run workflow*: branch `main`, type the version, tick what to
publish. It packages again from `main`, so the file has another checksum than yours. It signs in with
Microsoft Entra ID (variables `AZURE_CLIENT_ID` and `AZURE_TENANT_ID`), or with the secret `VSCE_PAT` as
long as such tokens work: Microsoft stops global tokens on January 27, 2027. To be asked a second time,
add yourself as a reviewer under *Settings > Environments > marketplace*.

## 5. Afterwards

- [ ] The [page in the Marketplace](https://marketplace.visualstudio.com/items?itemName=AniketSoni.docforge-vscode)
      shows the new version, text and pictures.
- [ ] Install it from the Marketplace in a clean profile and create one document.
- [ ] *Releases > Draft a new release*: tag `v<version>` on `main`, attach the package and its checksum,
      publish. Or publish the draft that the workflow made.
- [ ] A security repair: *Security > Advisories > New draft security advisory*, with the text from
      `docs/advisories/`. Publish it after the new version can be installed, not before.

## If something is wrong

The Marketplace does not go back to an older version for people who already updated. Repair it, raise the
version, and publish again. Until then users can choose *Install Specific Version...*; see
[UPGRADING.md](UPGRADING.md). Removing the whole extension from the Marketplace is not a way back: it also
removes it for everybody who has not installed it yet, and its numbers.
