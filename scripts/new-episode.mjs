// Creates a new episode from a content-type template.
// Usage: node scripts/new-episode.mjs <breaking|geopolitics|finance|tech|business|howto|facts> <slug> [--language hi|en|en-IN|...|both]
// Writes episodes/<slug>/episode.json (refuses to overwrite), prints the pacing notes and the next command.
// --language both: writes <slug> (English) and <slug>-hi (Hindi); the twin copies research.md/json + sources.md.
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import path from "node:path";
import { exists, root, datedSlug } from "./lib/media.mjs";
import { languageInfo, languages } from "./lib/languages.mjs";

const [type, rawSlug, ...rest] = process.argv.slice(2);
// Episodes go in a folder of today's date (episodes/YYYY-MM-DD/<slug>/) so a whole day can be deleted at once.
const slugOk = (s) => /^(\d{4}-\d{2}-\d{2}\/)?[a-z0-9][a-z0-9-]*$/i.test(s ?? "");
const slug = rawSlug && !rawSlug.startsWith("--") && slugOk(rawSlug) ? datedSlug(rawSlug) : rawSlug;
const types = ["breaking", "geopolitics", "finance", "tech", "business", "howto", "facts"];
if (!types.includes(type) || !slug || slug.startsWith("--")) {
  console.error(`Usage: node scripts/new-episode.mjs <${types.join("|")}> <slug> [--language <code>]`);
  process.exit(1);
}
if (!slugOk(rawSlug)) {
  console.error("Slug may only contain letters, digits and dashes.");
  process.exit(1);
}
const li = rest.indexOf("--language");
const language = li >= 0 ? rest[li + 1] : undefined;
// "both" = an English episode <slug> plus a Hindi twin <slug>-hi (one reel per language).
const BOTH = ["both", "en+hi", "hi+en"];
if (language && !BOTH.includes(language) && !languageInfo(language)) {
  console.error(`Unsupported language "${language}". Use one of: ${Object.keys(languages).join(", ")}, both.`);
  process.exit(1);
}
const plan = BOTH.includes(language ?? "")
  ? [
      { slug, language: "en" },
      { slug: `${slug}-hi`, language: "hi" },
    ]
  : [{ slug, language }];

const template = JSON.parse(await readFile(path.join(root, "episodes", "templates", `${type}.json`), "utf8"));
for (const p of plan) {
  const dest = path.join(root, "episodes", p.slug, "episode.json");
  if (await exists(dest)) {
    console.error(`Refusing to overwrite ${path.relative(root, dest)}.`);
    process.exit(1);
  }
}
for (const p of plan) {
  const dest = path.join(root, "episodes", p.slug, "episode.json");
  const dir = path.dirname(dest);
  const ep = { ...template };
  if (p.language) ep.language = p.language;
  if (plan.length > 1) ep.twin = plan.find((o) => o !== p).slug.split("/").pop();
  await mkdir(dir, { recursive: true });
  await writeFile(dest, `${JSON.stringify(ep, null, 2)}\n`, "utf8");
  // The Hindi twin reuses the research of the main slug (same facts, same ledger).
  if (p !== plan[0])
    for (const f of ["research.md", "research.json", "sources.md"]) {
      const from = path.join(root, "episodes", plan[0].slug, f);
      if ((await exists(from)) && !(await exists(path.join(dir, f)))) await copyFile(from, path.join(dir, f));
    }
  const ledger = path.join(dir, "sources.md");
  if (!(await exists(ledger)))
    await writeFile(
      ledger,
      "# Evidence ledger\n\nOne row per source actually opened and checked. Only claims listed here may appear in the episode.\n\n" +
        "| # | Title | Publisher | Date | URL | Claims supported | Caveats |\n|---|---|---|---|---|---|---|\n| 1 |  |  |  |  |  |  |\n",
      "utf8",
    );
  console.log(`Created ${path.relative(root, dest)} (+ sources.md ledger) from the ${type} template${p.language ? `, language ${p.language}` : ""}.`);
}
console.log(`\n${template.notes ?? ""}\n`);
if (plan.length > 1)
  console.log("Two episodes: write the English script first, then translate the SAME verified facts into natural Hindi (Devanagari) for the -hi twin (headlines, labels, narration, social).\n");
console.log(`Next:\n  npm run research -- "<topic>" --slug ${slug}${language && plan.length === 1 ? ` --lang ${language}` : ""}   (free digest: Wikipedia + GDELT news, people + India check)`);
for (const p of plan)
  console.log(`  fill sources.md and the scenes (placeholders fail validation), then: npm run make -- ${p.slug} && npm run qa -- ${p.slug}`);

