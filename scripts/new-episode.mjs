// Creates a new episode from a content-type template.
// Usage: node scripts/new-episode.mjs <breaking|geopolitics|finance|howto|facts> <slug> [--language hi|en-IN|...]
// Writes episodes/<slug>/episode.json (refuses to overwrite), prints the pacing notes and the next command.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { exists, root } from "./lib/media.mjs";
import { languageInfo, languages } from "./lib/languages.mjs";

const [type, slug, ...rest] = process.argv.slice(2);
const types = ["breaking", "geopolitics", "finance", "howto", "facts"];
if (!types.includes(type) || !slug || slug.startsWith("--")) {
  console.error(`Usage: node scripts/new-episode.mjs <${types.join("|")}> <slug> [--language <code>]`);
  process.exit(1);
}
if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug)) {
  console.error("Slug may only contain letters, digits and dashes.");
  process.exit(1);
}
const li = rest.indexOf("--language");
const language = li >= 0 ? rest[li + 1] : undefined;
if (language && !languageInfo(language)) {
  console.error(`Unsupported language "${language}". Use one of: ${Object.keys(languages).join(", ")}.`);
  process.exit(1);
}

const dest = path.join(root, "episodes", slug, "episode.json");
if (await exists(dest)) {
  console.error(`Refusing to overwrite ${path.relative(root, dest)}.`);
  process.exit(1);
}
const template = JSON.parse(await readFile(path.join(root, "episodes", "templates", `${type}.json`), "utf8"));
if (language) template.language = language;
await mkdir(path.dirname(dest), { recursive: true });
await writeFile(dest, `${JSON.stringify(template, null, 2)}\n`, "utf8");
const ledger = path.join(path.dirname(dest), "sources.md");
if (!(await exists(ledger)))
  await writeFile(
    ledger,
    "# Evidence ledger\n\nOne row per source actually opened and checked. Only claims listed here may appear in the episode.\n\n" +
      "| # | Title | Publisher | Date | URL | Claims supported | Caveats |\n|---|---|---|---|---|---|---|\n| 1 |  |  |  |  |  |  |\n",
    "utf8",
  );
console.log(`Created ${path.relative(root, dest)} (+ sources.md ledger) from the ${type} template.\n\n${template.notes ?? ""}\n`);
console.log(`Next:\n  npm run research -- "<topic>" --slug ${slug}${language ? ` --lang ${language}` : ""}   (free digest: Wikipedia + GDELT news)`);
console.log(`  fill sources.md and the scenes (placeholders fail validation), then: npm run make -- ${slug} && npm run qa -- ${slug}`);

