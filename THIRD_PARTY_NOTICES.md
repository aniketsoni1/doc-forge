# Third-Party Notices

DocForge bundles the following open-source packages. Each is distributed under
its own license; consult each project for full terms.

## Runtime dependencies

- **commander** - MIT - https://github.com/tj/commander.js
- **picocolors** - ISC - https://github.com/alexeyraspopov/picocolors
- **markdown-it** - MIT - https://github.com/markdown-it/markdown-it
- **sanitize-html** - MIT - https://github.com/apostrophecms/sanitize-html
- **htmlparser2** - MIT - https://github.com/fb55/htmlparser2

## Development dependencies (not shipped in the VSIX or CLI bundle at runtime)

- typescript, tsx, vitest, esbuild, eslint, typescript-eslint, @vscode/vsce,
  vite-tsconfig-paths, and associated `@types/*` packages.

The VSIX contains `ThirdPartyNotices.txt` with the licence texts of everything that
is really in it. Run `npm ls --all` for the complete, versioned dependency tree.
