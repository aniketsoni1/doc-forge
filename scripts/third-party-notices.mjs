// Writes the licences of everything that ends up inside a bundle.
//
// MIT, BSD, ISC and similar licences ask for one thing: that their text comes
// with every copy. A bundler removes it, so it has to be put next to the bundle.
// The list is read from the bundle itself and not kept by hand, so a new
// dependency cannot be forgotten.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/** Folder of the package a bundled file belongs to, or undefined for own code. */
function packageFolder(input) {
  const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input.replaceAll("\\", "/"));
  return match?.[1];
}

/**
 * @param {import("esbuild").Metafile} metafile
 * @param {{ cwd: string, outFile: string, extra?: { name: string, licence: string, text: string }[] }} options
 */
export function writeNotices(metafile, { cwd, outFile, extra = [] }) {
  const folders = new Set(Object.keys(metafile.inputs).map(packageFolder).filter(Boolean));
  const entries = new Map();
  const missing = [];

  for (const folder of folders) {
    const root = resolve(cwd, folder);
    const manifest = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
    const file = existsSync(root)
      ? readdirSync(root).find((name) => /^(?:licen[cs]e|copying)(?:[.-].*)?$/i.test(name))
      : undefined;
    const name = `${manifest.name} ${manifest.version}`;
    if (!file) missing.push(name);
    entries.set(name, {
      licence: typeof manifest.license === "string" ? manifest.license : "see text",
      text: file
        ? readFileSync(resolve(root, file), "utf8").trim()
        : `The package contains no licence file. Its manifest says: ${manifest.license ?? "nothing"}.`,
    });
  }
  for (const { name, licence, text } of extra) entries.set(name, { licence, text: text.trim() });

  const names = [...entries.keys()].sort((a, b) => a.localeCompare(b, "en"));
  const rule = "=".repeat(78);
  writeFileSync(
    outFile,
    [
      "Third-party software in this package",
      "",
      ...names.map((name) => `- ${name} (${entries.get(name).licence})`),
      ...names.flatMap((name) => ["", rule, name, rule, "", entries.get(name).text]),
      "",
    ].join("\n"),
  );
  console.log(`licences of ${names.length} components -> ${outFile}`);
  if (missing.length > 0) console.warn(`without a licence file: ${missing.join(", ")}`);
}
