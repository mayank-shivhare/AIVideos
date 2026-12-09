// Topic scout: finds BREAKING news and high-engagement CONTROVERSIES right now (free, keyless), ranks them, and
// pre-checks each one (duplicate check + optional fact check) so the agent only suggests stories that are safe to make.
// Sources: Google Trends "trending now" RSS (search interest, per country), Bing News RSS (breaking / controversy
// queries, per market), Wikipedia most-viewed pages (attention spikes). Reddit blocks scripts (HTTP 403), so it is not used.
// Usage: node scripts/trending.mjs [--geo IN|US|GB...] [--top 10] [--verify 5] [--only breaking|controversy|trending]
//   --verify N : run scripts/factcheck.mjs on the top N (slower, ~20-60 s each); 0 = skip.
// Writes episodes/<YYYY-MM-DD>/_scout/trending-<geo>.md + .json (daily scout report, not a video folder).
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { root, today } from "./lib/media.mjs";
import { bingNews } from "./lib/news.mjs";
import { findDuplicates, similarity, tokens } from "./lib/duplicates.mjs";
import { indiaRelevance } from "./lib/people.mjs";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const geo = opt("geo", "IN").toUpperCase();
const top = Math.max(1, Math.min(30, Number(opt("top", 10))));
const verifyN = Math.max(0, Math.min(10, Number(opt("verify", 5))));
const only = opt("only");
const MKT = { IN: "en-IN", US: "en-US", GB: "en-GB", AU: "en-AU", CA: "en-CA", SG: "en-SG", AE: "en-AE" }[geo] ?? "en-US";
const UA = { "User-Agent": "Mozilla/5.0 (AIVideos topic scout; personal project)" };

const decode = (s = "") =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
const tag = (xml, name) => decode(xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1]);
const hoursAgo = (d) => (d ? (Date.now() - Date.parse(d)) / 3600000 : 99);

/* ------------------------------ signal words ------------------------------ */
const BREAKING =
  /\b(breaking|just in|live updates?|dies|died|dead|killed|death toll|earthquake|tsunami|cyclone|flood|landslide|crash(es|ed)?|derail|explosion|blast|attack|shooting|stampede|fire|resigns?|arrested|sacked|sworn in|wins?|won|verdict|sentenced|launch(es|ed)?|evacuat|emergency|outbreak|strike|ceasefire|record)\b/i;
const CONTROVERSY =
  /\b(controvers(y|ial)|row|backlash|outrage|slams?|lashes out|hits back|fires back|war of words|spat|feud|clash(es)?|protests?|boycott|ban(ned)?|accus(es|ed|ation)|allegations?|alleges?|scandal|leak(ed)?|trolled|apolog(y|ises|izes)|criticis(m|ed|es)|condemn(s|ed)?|defamation|FIR|lawsuit|sues?|sued|walks? out|uproar|furore|storm|blasts?|mocks?|viral|claims?)\b|विवाद|हंगामा|बवाल|आरोप/i;
// Topics we report carefully but never chase for engagement.
const SENSITIVE = /\b(rape|sexual assault|minor|child abuse|suicide|communal|riot|lynch|religio|caste|beheading|terror)\b/i;

/* -------------------------------- collectors ------------------------------- */
async function googleTrends() {
  const res = await fetch(`https://trends.google.com/trending/rss?geo=${geo}`, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Google Trends HTTP ${res.status}`);
  const xml = await res.text();
  const out = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const query = tag(item, "title");
    const traffic = Number(tag(item, "ht:approx_traffic").replace(/[^\d]/g, "")) || 0;
    const news = [...item.matchAll(/<ht:news_item>([\s\S]*?)<\/ht:news_item>/g)].map(([, n]) => ({
      title: tag(n, "ht:news_item_title"),
      url: tag(n, "ht:news_item_url"),
      domain: tag(n, "ht:news_item_source"),
    }));
    out.push({ source: "Google Trends", query, title: news[0]?.title || query, traffic, date: new Date(tag(item, "pubDate")).toISOString(), news });
  }
  return out;
}

async function bingFeeds() {
  const queries = [
    ["breaking", geo === "IN" ? "breaking news India" : "breaking news"],
    ["breaking", "latest news today"],
    ["controversy", geo === "IN" ? "controversy row backlash India" : "controversy backlash"],
    ["controversy", "slams criticism outrage"],
  ];
  if (geo === "IN") queries.push(["controversy", "विवाद"], ["breaking", "ताज़ा खबर"]);
  const out = [];
  for (const [kind, q] of queries) {
    try {
      const lang = /[\u0900-\u097f]/.test(q) ? "hi" : "en";
      const items = await bingNews(q, { days: 2, max: 25, lang });
      for (const n of items)
        out.push({ source: `Bing News (${kind})`, query: "", title: n.title, traffic: 0, date: n.date, news: [{ title: n.title, url: n.url, domain: n.domain }] });
    } catch {
      // one failed query is fine
    }
  }
  return out;
}

async function wikipediaTop() {
  const d = new Date(Date.now() - 86400000);
  const ds = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}`;
  const res = await fetch(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${ds}`, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status}`);
  const j = await res.json();
  return (j.items?.[0]?.articles ?? [])
    .filter((a) => !/^(Main_Page|Special:|Wikipedia:|Portal:|File:|Help:|Talk:|Category:|Template:|.*_\(disambiguation\))|^XXX/.test(a.article))
    .filter((a) => !/^(Cleopatra|Google|Facebook|YouTube|Bible|Deaths_in_\d{4}|\d{4}_in_film|List_of_.*|ChatGPT|Instagram|Wordle)$/.test(a.article))
    .slice(0, 25)
    .map((a) => ({ source: "Wikipedia views", query: a.article.replace(/_/g, " "), title: a.article.replace(/_/g, " "), traffic: a.views, date: d.toISOString(), news: [] }));
}

/* --------------------------------- pipeline -------------------------------- */
const results = await Promise.allSettled([googleTrends(), bingFeeds(), wikipediaTop()]);
const sourceStatus = ["Google Trends", "Bing News", "Wikipedia views"].map((n, i) =>
  results[i].status === "fulfilled" ? `${n}: ${results[i].value.length}` : `${n}: failed (${results[i].reason.message})`,
);
const items = results
  .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
  // The channel narrates English/Hindi: drop other Indic scripts (Bengali..Malayalam) unless --scripts all.
  .filter((it) => opt("scripts") === "all" || !/[\u0980-\u0DFF]/.test(`${it.query} ${it.title}`));
if (!items.length) {
  console.error(`No trend sources reachable (${sourceStatus.join("; ")}).`);
  process.exit(1);
}

// Cluster items about the same story (word overlap of query + title).
const clusters = [];
for (const it of items) {
  const text = `${it.query} ${it.title}`;
  const c = clusters.find((k) => similarity(k.tokens, tokens(text)) >= 0.45 || (it.query && k.queries.has(it.query.toLowerCase())));
  if (c) {
    c.items.push(it);
    for (const w of tokens(text)) c.tokens.add(w);
    if (it.query) c.queries.add(it.query.toLowerCase());
  } else clusters.push({ items: [it], tokens: tokens(text), queries: new Set(it.query ? [it.query.toLowerCase()] : []) });
}

// Base fields per cluster; the score is computed after coverage enrichment below.
const base = clusters.map((c) => {
  const its = c.items;
  const headlines = [...new Map(its.flatMap((i) => (i.news.length ? i.news : [{ title: i.title, url: "", domain: "" }])).map((n) => [n.title, n])).values()];
  const trends = its.find((i) => i.source === "Google Trends");
  const wiki = its.find((i) => i.source === "Wikipedia views");
  const query = trends?.query || wiki?.query || [...tokens(headlines[0]?.title ?? "")].slice(0, 6).join(" ");
  return {
    query,
    title: (trends?.query || wiki?.query
      ? headlines[0]?.title && headlines[0].title !== query
        ? `${query}: ${headlines[0].title}`
        : `${query} (Wikipedia attention spike)`
      : headlines[0]?.title ?? query
    ).slice(0, 110),
    feeds: new Set(its.map((i) => i.source)),
    trendsTraffic: trends?.traffic ?? 0,
    wikiViews: wiki?.traffic ?? 0,
    newest: Math.min(...its.map((i) => hoursAgo(i.date))),
    headlines,
  };
});

function score(b) {
  const text = b.headlines.map((h) => h.title).join(" | ");
  const feeds = new Set([...b.feeds].map((f) => f.split(" (")[0]));
  const isBreaking = BREAKING.test(text) || b.feeds.has("Bing News (breaking)");
  const isControversy = CONTROVERSY.test(text) || b.feeds.has("Bing News (controversy)");
  const sensitive = SENSITIVE.test(text);
  const outlets = new Set(b.headlines.map((h) => h.domain).filter(Boolean)).size;
  let s = feeds.size * 2;
  const why = [];
  if (feeds.size > 1) why.push(`in ${feeds.size} feeds (${[...feeds].join(", ")})`);
  if (b.trendsTraffic) (s += Math.log10(b.trendsTraffic)), why.push(`Google searches ${b.trendsTraffic.toLocaleString("en-US")}+`);
  if (b.wikiViews) (s += Math.log10(b.wikiViews) / 2), why.push(`Wikipedia ${b.wikiViews.toLocaleString("en-US")} views`);
  s += Math.min(outlets, 10) * 0.6;
  if (outlets > 1) why.push(`${outlets} outlets covering`);
  if (b.newest < 6) (s += 2), why.push("last 6 h");
  else if (b.newest < 24) s += 1;
  if (isControversy) (s += 2.5), why.push("controversy/debate signals");
  if (isBreaking) (s += 1.5), why.push("breaking signals");
  if (sensitive) (s -= 2), why.push("SENSITIVE: report carefully, no engagement bait");
  const india = geo === "IN" && indiaRelevance({ topic: b.query, texts: b.headlines.map((h) => h.title), news: b.headlines }).related;
  if (india) s += 1;
  const category = isControversy ? "controversy" : isBreaking ? "breaking" : "trending";
  return { query: b.query, title: b.title, category, score: Number(s.toFixed(2)), why, headlines: b.headlines.slice(0, 4), newestHours: Number(b.newest.toFixed(1)), india, sensitive, outlets };
}

// Enrich the best 25 candidates with a 2-day news search: how widely is it covered, and how is it framed?
const pre = base.map((b) => ({ b, s: score(b) })).sort((x, y) => y.s.score - x.s.score).slice(0, 25);
for (const { b } of pre) {
  try {
    const lang = /[\u0900-\u097f]/.test(b.query) ? "hi" : "en";
    const cov = await bingNews(b.query, { days: 2, max: 20, lang });
    const known = new Set(b.headlines.map((h) => h.title));
    for (const n of cov) if (!known.has(n.title) && similarity(tokens(b.query), tokens(n.title)) > 0.15) b.headlines.push({ title: n.title, url: n.url, domain: n.domain });
    if (cov.length) b.newest = Math.min(b.newest, ...cov.map((n) => hoursAgo(n.date)));
  } catch {
    // keep base signals
  }
}
const scored = pre.map(({ b }) => score(b));

let ranked = scored
  .filter((s) => s.query && s.outlets >= 2) // a story needs at least two outlets to be worth checking
  .filter((s) => !only || s.category === only)
  .sort((a, b) => b.score - a.score)
  .slice(0, top);

// Duplicate check (local, instant) and fact check (network, slower) for the top items.
for (const [i, s] of ranked.entries()) {
  s.duplicates = (await findDuplicates({ topic: `${s.query} ${s.headlines[0]?.title ?? ""}`, days: 30 })).filter((d) => d.level === "duplicate");
  if (i < verifyN && !s.duplicates.length) {
    process.stdout.write(`Fact-checking ${i + 1}/${Math.min(verifyN, ranked.length)}: ${s.query} ... `);
    const r = spawnSync("node", ["scripts/factcheck.mjs", s.query, "--days", "3"], { cwd: root, encoding: "utf8", timeout: 180000 });
    s.factcheck = r.stdout?.match(/## Verdict: \w+ - ([\w-]+)/)?.[1] ?? "error";
    s.factReasons = r.stdout?.match(/## Verdict:[^\n]*\n((?:- [^\n]*\n)+)/)?.[1]?.trim().split("\n").map((l) => l.slice(2)) ?? [];
    console.log(s.factcheck);
  }
}
const status = (s) =>
  s.duplicates?.length
    ? "ALREADY MADE"
    : !s.factcheck
      ? "not verified yet"
      : { corroborated: "READY", weak: "NEEDS SOURCES", "single-source": "WAIT", disputed: "DO NOT USE", "no-coverage": "SKIP" }[s.factcheck] ?? "check failed";
ranked = ranked.map((s) => ({ ...s, status: status(s) }));

/* --------------------------------- report ---------------------------------- */
const type = (s) => (s.category === "controversy" ? "breaking" : s.category === "breaking" ? "breaking" : "facts");
const slugOf = (q) => [...tokens(q)].slice(0, 5).join("-").replace(/[^a-z0-9-]/g, "") || "topic";
const L = [
  `# Topic scout (${geo}) - ${today()}`,
  "",
  `Sources: ${sourceStatus.join("; ")}. Ranked by attention (search/pageviews), spread across feeds and outlets, freshness, and breaking/controversy signals.`,
  "Engagement is not truth: only READY items passed the automated fact check; still verify every claim.",
  "",
  "| # | Status | Type | Topic | Score | Why |",
  "|---|---|---|---|---|---|",
  ...ranked.map((s, i) => `| ${i + 1} | ${s.status} | ${s.category}${s.india ? " (India)" : ""} | ${s.title.replace(/\|/g, "/")} | ${s.score} | ${s.why.join("; ")} |`),
  "",
];
for (const [i, s] of ranked.entries()) {
  L.push(`## ${i + 1}. ${s.title} - ${s.status}`);
  L.push(`- Search query: "${s.query}"`);
  L.push(`- Category: ${s.category}${s.sensitive ? " (SENSITIVE)" : ""}; newest ${s.newestHours} h ago; fact check: ${s.factcheck ?? "not run"}${s.factReasons?.length ? ` (${s.factReasons.join("; ")})` : ""}`);
  for (const d of s.duplicates ?? []) L.push(`- Duplicate of ${d.slug} "${d.title}" (${d.published ? "published" : d.rendered ? "rendered" : "draft"})`);
  for (const h of s.headlines) L.push(`  - ${h.domain ? `${h.domain}: ` : ""}${h.title}${h.url ? ` ${h.url}` : ""}`);
  L.push(`- Start: \`npm run research -- "${s.query}" --slug ${slugOf(s.query)}\` (template: ${type(s)})`, "");
}
const md = L.join("\n");
console.log(`\n${md}`);
const dir = path.join(root, "episodes", today(), "_scout");
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, `trending-${geo.toLowerCase()}.md`), md, "utf8");
await writeFile(path.join(dir, `trending-${geo.toLowerCase()}.json`), `${JSON.stringify({ geo, date: today(), sources: sourceStatus, ranked }, null, 2)}\n`, "utf8");
console.log(`Wrote ${path.relative(root, path.join(dir, `trending-${geo.toLowerCase()}.md`))}`);











