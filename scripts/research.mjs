// Free, keyless research digest for a topic (no LLM, no tokens): Wikipedia background + recent news from GDELT.
// It only collects leads; every claim used in a video must still be checked on the source page (two sources for
// consequential claims, primary sources for official figures).
// Usage: node scripts/research.mjs "<topic>" [--slug <slug>] [--days 7] [--lang en] [--max 15]
//   --slug writes episodes/<slug>/research.md (digest) and creates episodes/<slug>/sources.md (ledger skeleton) if missing.
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { exists, root, datedSlug } from "./lib/media.mjs";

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
const UA = { "User-Agent": "AIVideos/2.0 research digest (personal video project)" };
const gdeltLang = { en: "english", hi: "hindi", es: "spanish", fr: "french", de: "german", pt: "portuguese", ar: "arabic" }[lang];

const getJson = async (url) => {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${new URL(url).host}: ${text.slice(0, 160).trim()}`);
  }
};
const ymd = (d) => d.toISOString().slice(0, 10);
const gdeltDate = (s) => (s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : "");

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

async function gdelt() {
  // GDELT DOC 2.0 API: free, no key, ~1 request per 5 s. Phrases with spaces must be quoted.
  const words = topic.trim();
  let q = /\s/.test(words) && !/["()]|\b(OR|AND)\b/.test(words) ? `"${words}"` : words;
  if (gdeltLang) q += ` sourcelang:${gdeltLang}`;
  const url =
    `https://api.gdeltproject.org/api/v2/doc/doc?format=json&mode=ArtList&sort=DateDesc` +
    `&maxrecords=${Math.min(75, max * 3)}&timespan=${days}d&query=${encodeURIComponent(q)}`;
  const j = await getJson(url);
  const seen = new Set();
  const list = [];
  for (const a of j.articles ?? []) {
    const key = (a.title ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (!key || seen.has(key)) continue; // syndicated copies
    seen.add(key);
    list.push({ title: a.title.trim(), url: a.url, domain: a.domain, date: gdeltDate(a.seendate), country: a.sourcecountry });
    if (list.length >= max) break;
  }
  return list;
}

async function bingNews() {
  const mkt = { en: "en-US", hi: "hi-IN", es: "es-ES", fr: "fr-FR", de: "de-DE", pt: "pt-BR", ar: "ar-SA" }[lang] ?? "en-US";
  const url = `https://www.bing.com/news/search?format=rss&setmkt=${mkt}&q=${encodeURIComponent(topic)}`;
  const res = await fetch(url, { headers: { ...UA, "User-Agent": "Mozilla/5.0 (AIVideos research digest)" }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from www.bing.com`);
  const xml = await res.text();
  const decode = (s = "") =>
    s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
  const tag = (item, name) => decode(item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1]);
  const cutoff = Date.now() - days * 86400000;
  const seen = new Set();
  const list = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    let link = tag(item, "link");
    try {
      link = new URL(link).searchParams.get("url") ?? link; // unwrap Bing redirect
    } catch {
      // keep as is
    }
    const title = tag(item, "title");
    const when = Date.parse(tag(item, "pubDate"));
    if (!title || !link || (Number.isFinite(when) && when < cutoff)) continue;
    const key = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    let domain = tag(item, "News:Source");
    try {
      domain ||= new URL(link).hostname.replace(/^www\./, "");
    } catch {
      // ignore
    }
    list.push({ title, url: link, domain, date: Number.isFinite(when) ? ymd(new Date(when)) : "" });
    if (list.length >= max) break;
  }
  return list.sort((a, b) => b.date.localeCompare(a.date));
}

const [wiki, news] = await Promise.allSettled([wikipedia(), gdelt()]);
let newsSource = "GDELT";
let newsResult = news;
if (news.status === "rejected" || !news.value.length) {
  // Fallback: Bing News RSS (free, no key). Some networks block GDELT.
  const why = news.status === "rejected" ? news.reason.message : "no results";
  console.warn(`GDELT: ${why}; trying Bing News RSS.`);
  newsSource = `Bing News RSS (GDELT: ${why})`;
  newsResult = await bingNews().then((value) => ({ status: "fulfilled", value }), (reason) => ({ status: "rejected", reason }));
}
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
lines.push("");
const digest = lines.join("\n");
console.log(digest);

if (slug) {
  const dir = path.join(root, "episodes", slug);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "research.md"), digest, "utf8");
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





