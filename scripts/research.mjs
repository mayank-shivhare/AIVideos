// Free, keyless research digest for a topic (no LLM, no tokens): Wikipedia background + recent news from GDELT.
// It only collects leads; every claim used in a video must still be checked on the source page (two sources for
// consequential claims, primary sources for official figures).
// It also lists real people found in the story (Wikidata humans with a free Commons portrait) and flags India-related
// topics so the agent can ask the user: Hindi, English or both?
// Before anything else it checks for DUPLICATES (an existing episode on the same story) and lists them.
// Usage: node scripts/research.mjs "<topic>" [--slug <slug>] [--days 7] [--lang en] [--max 15] [--no-people]
//   --slug writes episodes/<slug>/research.md (digest) + research.json (people, indiaRelated, news, duplicates) and
//   creates episodes/<slug>/sources.md (ledger skeleton) if missing. Next step: npm run factcheck -- "<topic>" --slug <slug>
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { exists, root, datedSlug } from "./lib/media.mjs";
import { commonsFileInfo, findPeople, indiaRelevance } from "./lib/people.mjs";
import { getJson, searchNews, ymd } from "./lib/news.mjs";
import { findDuplicates, formatDuplicates } from "./lib/duplicates.mjs";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const topic = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
if (!topic) {
  console.error('Usage: node scripts/research.mjs "<topic>" [--slug <slug>] [--days 7] [--lang en] [--max 15]');
  process.exit(1);
}
const slugArg = opt("slug");
const slug = slugArg ? datedSlug(slugArg) : undefined;
const days = Math.max(1, Math.min(90, Number(opt("days", 7))));
const lang = opt("lang", "en").split("-")[0];
const max = Math.max(1, Math.min(50, Number(opt("max", 15))));

async function wikipedia() {
  const base = `https://${lang}.wikipedia.org`;
  const search = await getJson(
    `${base}/w/api.php?action=query&list=search&format=json&srlimit=3&srsearch=${encodeURIComponent(topic)}`,
  );
  const out = [];
  for (const hit of search.query?.search ?? []) {
    try {
      const s = await getJson(`${base}/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, "_"))}`);
      out.push({
        title: s.title,
        url: s.content_urls?.desktop?.page ?? `${base}/wiki/${encodeURIComponent(hit.title)}`,
        updated: s.timestamp?.slice(0, 10) ?? "",
        extract: (s.extract ?? "").replace(/\s+/g, " ").trim(),
      });
    } catch {
      // skip a failed summary
    }
  }
  return out;
}

const [wiki, news] = await Promise.allSettled([wikipedia(), searchNews(topic, { days, max, lang })]);
const newsSource = news.status === 'fulfilled' ? news.value.source : 'none';
const newsResult =
  news.status === 'fulfilled' && !news.value.error
    ? { status: 'fulfilled', value: news.value.items }
    : { status: 'rejected', reason: new Error(news.status === 'fulfilled' ? news.value.error : news.reason.message) };
const lines = [
  `# Research digest: ${topic}`,
  "",
  `Generated ${ymd(new Date())} by scripts/research.mjs (Wikipedia ${lang}; news from the last ${days} days, GDELT with Bing News RSS fallback). Leads only: open each source, check the date and that it supports the claim before using it.`,
  "",
  "## Background (Wikipedia)",
];
if (wiki.status === "fulfilled" && wiki.value.length)
  for (const w of wiki.value) lines.push(`- **${w.title}** (updated ${w.updated}) ${w.url}`, `  ${w.extract.slice(0, 600)}`);
else lines.push(`- none (${wiki.status === "rejected" ? wiki.reason.message : "no results"})`);
lines.push("", `## Recent news (${newsSource}, newest first)`);
if (newsResult.status === "fulfilled" && newsResult.value.length) {
  for (const n of newsResult.value) lines.push(`- ${n.date} | ${n.domain} | ${n.title} | ${n.url}`);
  const domains = new Set(newsResult.value.map((n) => n.domain));
  lines.push("", `${newsResult.value.length} articles from ${domains.size} outlets. Prefer primary sources (official statements, agencies, data publishers) and wire services; confirm consequential claims in two independent outlets.`);
} else lines.push(`- none (${newsResult.status === "rejected" ? newsResult.reason.message : "no results; try fewer or different words, or a longer --days"})`);

// People in the story (suggested real photos) and India relevance (suggest a Hindi version).
const newsList = newsResult.status === "fulfilled" ? newsResult.value : [];
const wikiList = wiki.status === "fulfilled" ? wiki.value : [];
let people = [];
if (!args.includes("--no-people")) {
  people = await findPeople({
    topic,
    titles: newsList.map((n) => n.title),
    wikiTitles: wikiList.map((w) => w.title),
    lang: lang === "hi" ? "en" : lang, // name extraction works on Latin-script headlines; English Wikidata labels are the most complete
  });
  // Check the portrait licence now so the agent only suggests usable photos.
  for (const p of people) {
    if (!p.photoFile) continue;
    try {
      const info = await commonsFileInfo(p.photoFile);
      p.photoLicense = info.license;
      p.photoPage = info.page;
    } catch (e) {
      p.photoProblem = e.message;
    }
  }
}
const india = indiaRelevance({
  topic,
  texts: [...wikiList.map((w) => `${w.title} ${w.extract}`), ...newsList.map((n) => n.title)],
  news: newsList,
  people,
});

lines.push("", "## People in this story (suggested photos)");
if (people.length) {
  for (const p of people) {
    const photo = p.photoFile
      ? p.photoProblem
        ? `portrait ${p.photoFile} NOT usable (${p.photoProblem}); use "photoQuery": "${p.name}"`
        : `portrait ${p.photoFile} (${p.photoLicense}) -> scene: "visual": "photo", "person": "${p.name}"`
      : `no Wikidata portrait; try "photoQuery": "${p.name}"`;
    lines.push(`- **${p.name}**${p.nameHi ? ` (${p.nameHi})` : ""}: ${p.description || "person"}${p.indian ? " [Indian]" : ""} | ${p.wikipedia}`, `  ${photo}`);
  }
  lines.push("", "Use a real photo on the scene that names the person (never an AI image of a real person). Confirm the photo shows the right person on the contact sheet.");
} else lines.push("- none detected");

lines.push("", "## Audience and language");
if (india.related) {
  lines.push(
    `- India-related: YES (${india.reasons.join("; ")}).`,
    "- ASK THE USER before writing the script: make the reel in **Hindi**, **English**, or **both**?",
    `  Then: \`npm run template -- <type> ${slugArg ?? "<slug>"} --language hi|en|both\` (both = <slug> in English + <slug>-hi in Hindi).`,
  );
} else lines.push(`- India-related: no${india.reasons.length ? ` (weak signals: ${india.reasons.join("; ")})` : ""}. Default language: English.`);

// Duplicate check: have we already made a video on this story?
const duplicates = await findDuplicates({ topic, people: people.map((p) => p.name), excludeSlug: slug });
lines.push("", "## Duplicate check (existing episodes)", ...formatDuplicates(duplicates));
lines.push("", "## Next: fact check", `- Run \`npm run factcheck -- "${topic}"${slugArg ? ` --slug ${slugArg}` : ""}\` before choosing this story.`);
lines.push("");
const digest = lines.join("\n");
console.log(digest);
if (duplicates.some((d) => d.level === "duplicate"))
  console.log("\n>>> POSSIBLE DUPLICATE: a video on this story already exists. Ask the user: skip, make an update with a new angle, or make it anyway. <<<");
if (india.related) console.log("\n>>> India-related topic: ask the user whether to make the reel in Hindi, English or both. <<<");
if (people.length) console.log(`>>> People found: ${people.map((p) => p.name).join(", ")}. Suggest real photos for the scenes that mention them. <<<`);

if (slug) {
  const dir = path.join(root, "episodes", slug);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "research.md"), digest, "utf8");
  await writeFile(
    path.join(dir, "research.json"),
    `${JSON.stringify(
      { topic, generated: ymd(new Date()), indiaRelated: india.related, indiaReasons: india.reasons, people, news: newsList, duplicates },
      null,
      2,
    )}\n`,
    "utf8",
  );
  const ledger = path.join(dir, "sources.md");
  if (!(await exists(ledger))) {
    await writeFile(
      ledger,
      `# Evidence ledger: ${topic}\n\nOne row per source actually opened and checked. Only claims listed here may appear in the episode.\n\n` +
        "| # | Title | Publisher | Date | URL | Claims supported | Caveats |\n|---|---|---|---|---|---|---|\n| 1 |  |  |  |  |  |  |\n",
      "utf8",
    );
  }
  console.log(`Wrote episodes/${slug}/research.md${(await exists(ledger)) ? " and the sources.md ledger" : ""}.`);
}





