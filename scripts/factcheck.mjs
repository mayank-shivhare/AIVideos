// Fact checker (free, keyless; optional free Google Fact Check key). Run it BEFORE choosing a story, and again before render.
// It does not decide truth by itself; it measures how well a story is supported and flags known debunks:
//   1. Corroboration: how many independent outlets report it, how many are established/wire/official sources.
//   2. Debunk scan:  searches news for "<topic> fact check / fake / hoax / misleading" and flags fact-checker hits
//                    (Alt News, BOOM, Factly, Vishvas News, Newschecker, AFP Fact Check, Snopes, PolitiFact, ...).
//      Optional:     Google Fact Check Tools API (free key GOOGLE_FACTCHECK_API_KEY) for ClaimReview ratings.
//   3. Ledger (--slug): sources.md rows have URLs that open, >= 2 independent publishers, at least one established.
//   4. Episode (--slug): every scene's sourceLabel publisher appears in the ledger.
// Verdicts: corroborated | weak (few/unestablished sources) | single-source | disputed (fact-checkers flag it) | no-coverage.
// Usage: node scripts/factcheck.mjs "<topic or claim>" [--slug <slug>] [--days 7] [--lang en] [--claim "<exact claim>"]...
//        node scripts/factcheck.mjs --slug <slug>            (topic from research.json / episode title)
// Writes episodes/<slug>/factcheck.md + factcheck.json. Exit: 0 ok, 2 disputed / no coverage / ledger failing, 1 usage.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { datedSlug, resolveEpisode, root } from "./lib/media.mjs";
import { bingNews, getJson, searchNews, ymd } from "./lib/news.mjs";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const claims = args.flatMap((a, i) => (a === "--claim" && args[i + 1] ? [args[i + 1]] : []));
const slugArg = opt("slug");
const days = Math.max(1, Math.min(90, Number(opt("days", 7))));
const lang = opt("lang", "en").split("-")[0];

// Episode folder (if any): resolve an existing episode first, else today's dated folder.
let dir;
if (slugArg) {
  const ep = resolveEpisode(slugArg);
  dir = existsSync(path.resolve(root, ep)) ? path.dirname(path.resolve(root, ep)) : path.join(root, "episodes", datedSlug(slugArg));
}
const readJson = async (p) => (existsSync(p) ? JSON.parse(await readFile(p, "utf8")) : undefined);
const research = dir ? await readJson(path.join(dir, "research.json")) : undefined;
const episode = dir ? await readJson(path.join(dir, "episode.json")) : undefined;
const topic =
  args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--"))) ?? research?.topic ?? episode?.title;
if (!topic) {
  console.error('Usage: node scripts/factcheck.mjs "<topic or claim>" [--slug <slug>] [--days 7] [--claim "..."]');
  process.exit(1);
}

/* --------------------------- outlet classification --------------------------- */
const norm = (s = "") => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const ESTABLISHED = [
  // wires and international
  "reuters", "apnews", "associatedpress", "afp", "bbc", "nytimes", "newyorktimes", "washingtonpost", "wsj", "wallstreetjournal",
  "ftcom", "financialtimes", "bloomberg", "theguardian", "guardian", "cnn", "npr", "aljazeera", "economist", "cnbc", "dwcom",
  "deutschewelle", "france24", "abcnetau", "nbcnews", "cbsnews", "abcnews", "axios", "politico", "theatlantic", "time", "skynews",
  "nikkei", "scmp", "thehill", "usatoday", "latimes", "independent", "telegraph",
  // India
  "pti", "ptinews", "ani", "aninews", "ians", "thehindu", "indianexpress", "hindustantimes", "ndtv", "timesofindia", "livemint",
  "mint", "economictimes", "businessstandard", "indiatoday", "theprint", "scroll", "deccanherald", "moneycontrol", "thewire",
  "newindianexpress", "tribuneindia", "outlookindia", "firstpost", "news18", "aajtak", "bhaskar", "jagran", "amarujala",
  "businesstoday", "theweek", "middayindia", "deccanchronicle", "telegraphindia",
  // official / primary (government domains are matched by suffix below)
  "pibgovin", "whoint", "unorg", "rbiorgin", "sebi", "imf", "worldbank", "federalreserve", "ecb", "isro",
];
const FACT_CHECKERS = [
  "altnews", "boomlive", "boom", "factly", "newschecker", "vishvasnews", "webqoof", "factcheckafp", "afpfactcheck", "snopes",
  "politifact", "factcheckorg", "fullfact", "leadstories", "newsmeter", "digiteye", "factcrescendo", "logicallyfacts",
  "indiatodayfactcheck", "reutersfactcheck", "factchecker", "factcheck",
];
const host = (u = "") => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const outletName = (n) => (n.domain || host(n.url)).replace(/\s+on\s+msn$/i, "").trim();
const outletKey = (n) => norm(outletName(n)).replace(/(com|in|org|net|couk)$/, "");
const matchesList = (n, list) => {
  const h = host(n.url);
  const keys = [norm(outletName(n)), norm(h), ...h.split(".").map(norm)].filter(Boolean);
  // Long names may be contained (e.g. "hindustantimes" in "hindustantimescom"); short ones (ani, pti, bbc) must match exactly.
  return list.some((w) => keys.some((k) => (w.length >= 6 ? k.includes(w) : k === w || k === `${w}com` || k === `${w}in`)));
};
const isEstablished = (n) => matchesList(n, ESTABLISHED) || /\.(gov|gov\.in|nic\.in|int)$/.test(host(n.url));
const isFactChecker = (n) => matchesList(n, FACT_CHECKERS) || /fact[\s-]?check/i.test(n.url ?? "");
const DEBUNK = /\b(fake|hoax|false|fals(e|ely) claim|misleading|debunk(ed)?|fabricated|morphed|doctored|old video|not true|no evidence|rumou?r|satire|ai[- ]generated|deepfake)\b|फर्जी|झूठ|भ्रामक|फेक/i;

/* --------------------------------- checks --------------------------------- */
const report = { topic, generated: ymd(new Date()), days, claims, coverage: {}, debunks: [], googleClaims: [], ledger: null, episode: null };

// 1. Corroboration (reuse research.json news when it is from today, else search).
let news = research?.generated === ymd(new Date()) && research?.news?.length ? research.news : null;
let newsSource = "research.json";
if (!news) {
  const r = await searchNews(topic, { days, max: 30, lang });
  news = r.items;
  newsSource = r.error ? `none (${r.error})` : r.source;
}
const outlets = new Map();
for (const n of news) {
  const k = outletKey(n);
  if (!k) continue;
  if (!outlets.has(k)) outlets.set(k, { name: outletName(n), established: isEstablished(n), url: n.url, date: n.date, title: n.title });
}
const established = [...outlets.values()].filter((o) => o.established);
report.coverage = {
  source: newsSource,
  articles: news.length,
  outlets: outlets.size,
  established: established.map((o) => o.name),
  newest: news.map((n) => n.date).filter(Boolean).sort().pop() ?? "",
  sample: [...outlets.values()].slice(0, 12),
};

// 2. Debunk scan: fact-checkers and debunk words around the topic (and each explicit claim).
const debunkQueries = [`${topic} fact check`, `${topic} fake OR hoax OR misleading OR false`, ...claims.map((c) => `${c} fact check`)];
const seenDebunk = new Set();
for (const q of debunkQueries) {
  try {
    for (const n of await bingNews(q, { days: Math.max(days, 30), max: 20, lang })) {
      const text = `${n.title} ${n.description ?? ""}`;
      const relevant = [...topicWords(topic)].filter((w) => text.toLowerCase().includes(w)).length >= Math.min(2, topicWords(topic).size);
      if (!relevant || seenDebunk.has(n.url)) continue;
      const checker = isFactChecker(n);
      const debunkWords = DEBUNK.test(text);
      if (!(checker || debunkWords)) continue;
      seenDebunk.add(n.url);
      report.debunks.push({ outlet: outletName(n), factChecker: checker, debunkWords, title: n.title, url: n.url, date: n.date });
    }
  } catch (e) {
    report.debunkError = e.message;
  }
}
function topicWords(t) {
  return new Set(
    t
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 3),
  );
}

// Optional Google Fact Check Tools API (free key).
const key = process.env.GOOGLE_FACTCHECK_API_KEY;
if (key) {
  for (const q of [topic, ...claims]) {
    try {
      const j = await getJson(
        `https://factchecktools.googleapis.com/v1alpha1/claims:search?pageSize=10&languageCode=${lang}&query=${encodeURIComponent(q)}&key=${key}`,
      );
      for (const c of j.claims ?? [])
        for (const r of c.claimReview ?? [])
          report.googleClaims.push({ claim: c.text, rating: r.textualRating, publisher: r.publisher?.name, url: r.url, date: r.reviewDate?.slice(0, 10) });
    } catch (e) {
      report.googleError = e.message;
    }
  }
}

// 3. Ledger check (sources.md).
const ledgerPath = dir ? path.join(dir, "sources.md") : undefined;
if (ledgerPath && existsSync(ledgerPath)) {
  const rows = (await readFile(ledgerPath, "utf8"))
    .split(/\r?\n/)
    .filter((l) => /^\|\s*\d+\s*\|/.test(l))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()))
    .map(([num, title, publisher, date, url, claimsCol, caveats]) => ({ num, title, publisher, date, url, claims: claimsCol, caveats }))
    .filter((r) => r.url || r.title || r.publisher);
  const checked = [];
  for (const r of rows.slice(0, 20)) {
    let status = "no url";
    if (/^https?:\/\//.test(r.url ?? "")) {
      try {
        const res = await fetch(r.url, { method: "GET", redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (AIVideos fact check)" }, signal: AbortSignal.timeout(20000) });
        status = res.status < 400 ? "ok" : res.status === 401 || res.status === 403 ? `blocked ${res.status} (check by hand)` : `HTTP ${res.status}`;
        res.body?.cancel?.();
      } catch (e) {
        status = `unreachable (${e.name === "TimeoutError" ? "timeout" : e.message})`;
      }
    }
    checked.push({ ...r, status, established: isEstablished({ domain: r.publisher, url: r.url }) });
  }
  const publishers = new Set(checked.filter((r) => r.url).map((r) => norm(r.publisher || host(r.url))));
  const problems = [];
  if (!checked.length) problems.push("ledger is empty");
  if (publishers.size < 2) problems.push(`only ${publishers.size} independent publisher(s); need >= 2`);
  if (!checked.some((r) => r.established)) problems.push("no established/wire/official source");
  const broken = checked.filter((r) => /^(HTTP|unreachable|no url)/.test(r.status));
  if (broken.length) problems.push(`${broken.length} source(s) without a working URL`);
  if (checked.some((r) => !r.claims)) problems.push("some rows do not say which claims they support");
  report.ledger = { rows: checked, publishers: publishers.size, problems, ok: problems.filter((p) => !/claims they support/.test(p)).length === 0 };
}

// 4. Episode check: every scene's source label should be in the ledger.
if (episode?.scenes && report.ledger) {
  const pubs = report.ledger.rows.map((r) => norm(r.publisher || host(r.url))).filter(Boolean);
  const missing = [];
  for (const [i, s] of episode.scenes.entries()) {
    const label = norm((s.sourceLabel ?? "").split(/[·|,-]/)[0]);
    if (!label) continue;
    if (!pubs.some((p) => p.includes(label) || label.includes(p))) missing.push(`Scene ${i + 1}: "${s.sourceLabel}"`);
  }
  report.episode = { scenes: episode.scenes.length, unmatchedSourceLabels: missing };
}

/* --------------------------------- verdict --------------------------------- */
const checkerHits = report.debunks.filter((d) => d.factChecker);
const badRatings = report.googleClaims.filter((c) => /false|fake|misleading|incorrect|wrong|pants|unproven|no evidence|altered|satire|फर्जी|भ्रामक/i.test(c.rating ?? ""));
let verdict;
const reasons = [];
if (badRatings.length || checkerHits.some((d) => d.debunkWords)) {
  verdict = "disputed";
  reasons.push(`${checkerHits.length + badRatings.length} fact-check result(s) question this story or a related claim`);
} else if (!news.length) {
  verdict = "no-coverage";
  reasons.push("no news coverage found in the window");
} else if (outlets.size === 1) {
  verdict = "single-source";
  reasons.push("only one outlet reports it");
} else if (established.length >= 2 || (established.length >= 1 && outlets.size >= 3)) {
  verdict = "corroborated";
  reasons.push(`${outlets.size} outlets, ${established.length} established (${established.slice(0, 5).map((o) => o.name).join(", ")})`);
} else {
  verdict = "weak";
  reasons.push(`${outlets.size} outlets but ${established.length} established`);
}
if (report.debunks.length && verdict !== "disputed") reasons.push(`${report.debunks.length} item(s) with debunk words to read (may be unrelated)`);
report.verdict = verdict;
report.reasons = reasons;
const ledgerFail = report.ledger && !report.ledger.ok;
report.ok = !["disputed", "no-coverage"].includes(verdict) && !ledgerFail;

/* --------------------------------- output --------------------------------- */
const icon = { corroborated: "PASS", weak: "WARN", "single-source": "WARN", disputed: "FAIL", "no-coverage": "FAIL" }[verdict];
const L = [
  `# Fact check: ${topic}`,
  "",
  `Generated ${report.generated} by scripts/factcheck.mjs (news window ${days} days). Automated signals only: a human/agent must still confirm each claim on the source page.`,
  "",
  `## Verdict: ${icon} - ${verdict}`,
  ...reasons.map((r) => `- ${r}`),
  "",
  `## Coverage (${report.coverage.source})`,
  `- ${report.coverage.articles} articles, ${report.coverage.outlets} independent outlets, newest ${report.coverage.newest || "n/a"}`,
  `- Established/wire/official: ${report.coverage.established.join(", ") || "none"}`,
  ...report.coverage.sample.map((o) => `  - ${o.established ? "[est] " : ""}${o.name} | ${o.date} | ${o.title} | ${o.url}`),
  "",
  "## Fact-checker / debunk scan",
];
if (report.debunks.length)
  for (const d of report.debunks) L.push(`- ${d.factChecker ? "[FACT-CHECKER] " : ""}${d.outlet} | ${d.date} | ${d.title} | ${d.url}`);
else L.push(`- nothing found${report.debunkError ? ` (search error: ${report.debunkError})` : ""}`);
if (key) {
  L.push("", "## Google Fact Check (ClaimReview)");
  if (report.googleClaims.length) for (const c of report.googleClaims) L.push(`- **${c.rating}** - ${c.publisher}: "${c.claim}" ${c.url}`);
  else L.push(`- no reviews${report.googleError ? ` (error: ${report.googleError})` : ""}`);
} else L.push("", "(Optional: set a free GOOGLE_FACTCHECK_API_KEY to add Google Fact Check ClaimReview results.)");
if (report.ledger) {
  L.push("", `## Evidence ledger (sources.md): ${report.ledger.ok ? "PASS" : "FAIL"}`);
  for (const r of report.ledger.rows) L.push(`- #${r.num} ${r.publisher || "?"} | ${r.date || "?"} | ${r.status}${r.established ? " [est]" : ""} | ${r.url || "no url"}`);
  for (const p of report.ledger.problems) L.push(`- problem: ${p}`);
}
if (report.episode) {
  L.push("", "## Episode source labels");
  if (report.episode.unmatchedSourceLabels.length) for (const m of report.episode.unmatchedSourceLabels) L.push(`- not in ledger: ${m}`);
  else L.push("- every scene source label matches a ledger publisher");
}
L.push(
  "",
  "## What to do",
  {
    corroborated: "- OK to select. Still confirm every on-screen claim on the source page and fill sources.md.",
    weak: "- Find at least one established/wire/official source confirming it before selecting; attribute claims (\"according to ...\").",
    "single-source": "- Do not select yet: wait for independent confirmation or present it clearly as \"<outlet> reports ...\" with the user's approval.",
    disputed: "- Do NOT select as fact. Read the fact-check links; either drop the story or make it about the debunk itself.",
    "no-coverage": "- Do not select: no coverage found. Check spelling, try other words or a longer --days.",
  }[verdict],
  "",
);
const md = L.join("\n");
console.log(md);
if (dir) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "factcheck.md"), md, "utf8");
  await writeFile(path.join(dir, "factcheck.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`Wrote ${path.relative(root, path.join(dir, "factcheck.md"))}`);
}
process.exitCode = report.ok ? 0 : 2;



