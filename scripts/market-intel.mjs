// Market intelligence brief for the daily US / India stock-market episodes.
// Usage: node scripts/market-intel.mjs [--date YYYY-MM-DD] [--market us|india|both] [--no-news]
// Emits: episodes/<date>/_scout/market-intel-india.md and/or market-intel-us.md
//
// What it does (pure code, no LLM):
//  - India: NSE allIndices (cookie bootstrap) -> index closes, market breadth (advances/declines),
//    and a DATA-DRIVEN sector ranking (NIFTY BANK/IT/PHARMA/AUTO/FMCG/METAL/REALTY/OIL & GAS/... by
//    today's % change); BSE Sensex; USD/INR derived from ECB; gold-in-INR from spot + USD/INR.
//  - USA: FRED latest closes for SP500/NASDAQ100/DJIA/DGS10 (FRED has no sector/stock series, so US
//    sector/stock impact stays news-driven and must be sourced by the agent -- see the checklist).
//  - Both: runs scripts/research.mjs (--days 2) for same-day breaking-news LEADS (headlines + URLs).
//    Leads are never evidence: the agent must open the top sources, fill sources.md, and fact-check.
// No-fallback rule: a blocked source is reported as BLOCKED in the brief; numbers are never invented
// or substituted. The brief always exits 0 (it is a report); blockers are inside the file.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf("--" + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const now = new Date();
const pad = (n) => String(n).padStart(2, "0");
const date = opt("date", now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()));
const market = opt("market", "both");
const noNews = args.includes("--no-news");
const scoutDir = path.join(root, "episodes", date, "_scout");
await mkdir(scoutDir, { recursive: true });

const num = (v) => {
  const n = Number(v);
  return v !== "" && v !== null && v !== undefined && Number.isFinite(n) ? n : null;
};
const pctFmt = (n) => (n === null ? "n/a" : (n >= 0 ? "+" : "") + n.toFixed(2) + "%");
const isoDay = (d) => d.toISOString().slice(0, 10);

async function fetchText(url, { headers = {}, timeoutMs = 15000, label = "fetch" } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ac.signal });
    if (!res.ok) throw new Error(label + ": HTTP " + res.status + " for " + url.split("?")[0]);
    return await res.text();
  } catch (e) {
    throw new Error(label + ": " + (e.name === "AbortError" ? "timed out after " + timeoutMs + "ms" : e.message));
  } finally {
    clearTimeout(t);
  }
}

// Cookie bootstrap: NSE/BSE gate their JSON APIs behind a session cookie obtained by first
// requesting the homepage with browser-like headers. Cookies stay in-process only.
async function bootstrapCookies(homepageUrl, label) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 10000);
  try {
    const res = await fetch(homepageUrl, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
      signal: ac.signal,
    });
    if (!res.ok) throw new Error(label + " bootstrap: HTTP " + res.status);
    const raw = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie")];
    return raw.filter(Boolean).map((c) => String(c).split(";")[0]).join("; ");
  } catch (e) {
    throw new Error(label + " bootstrap: " + (e.name === "AbortError" ? "timed out" : e.message));
  } finally {
    clearTimeout(t);
  }
}

async function fredKey() {
  if (process.env.FRED_API_KEY) return { key: process.env.FRED_API_KEY, from: "environment" };
  try {
    const env = await readFile(path.join(root, ".env"), "utf8");
    const m = /^FRED_API_KEY=(.+)$/m.exec(env);
    if (m) return { key: m[1].trim(), from: ".env" };
  } catch { /* no .env: reported as blocked below */ }
  return { key: null, from: null };
}

async function fredLatest(symbol, key) {
  const start = isoDay(new Date(Date.now() - 14 * 86400000));
  const url = "https://api.stlouisfed.org/fred/series/observations?series_id=" + symbol + "&api_key=" + key + "&file_type=json&observation_start=" + start;
  const json = JSON.parse(await fetchText(url, { headers: { "User-Agent": "AIVideos/1.0 (+news-infographic)" }, label: "FRED " + symbol }));
  const obs = (json.observations ?? []).filter((o) => num(o.value) !== null);
  if (obs.length < 2) throw new Error("FRED " + symbol + ": fewer than 2 observations.");
  const last = obs[obs.length - 1];
  const prev = obs[obs.length - 2];
  return { value: num(last.value), date: last.date, changePct: (num(last.value) / num(prev.value) - 1) * 100 };
}

async function ecbLast(sym) {
  const startPeriod = isoDay(new Date(Date.now() - 14 * 86400000));
  const url = "https://data-api.ecb.europa.eu/service/data/EXR/D." + sym + ".EUR.SP00.A?startPeriod=" + startPeriod + "&format=csvdata";
  const text = await fetchText(url, { headers: { "User-Agent": "AIVideos/1.0 (+news-infographic)" }, label: "ECB EUR/" + sym });
  const rows = text.trim().split(/\r?\n/).map((r) => r.split(","));
  const head = rows[0] ?? [];
  const ti = head.indexOf("TIME_PERIOD");
  const vi = head.indexOf("OBS_VALUE");
  if (ti < 0 || vi < 0) throw new Error("ECB EUR/" + sym + ": unexpected CSV shape.");
  const valid = rows.slice(1).filter((r) => num(r[vi]) !== null);
  if (!valid.length) throw new Error("ECB EUR/" + sym + ": no values returned.");
  const last = valid[valid.length - 1];
  return { value: num(last[vi]), date: last[ti] };
}

async function goldSpot() {
  const json = JSON.parse(await fetchText("https://api.gold-api.com/price/XAU", { headers: { "User-Agent": "AIVideos/1.0 (+news-infographic)" }, label: "Gold spot" }));
  if (typeof json.price !== "number") throw new Error("Gold spot: unexpected response shape.");
  return { price: json.price, date: (json.updatedAt ?? "").slice(0, 10) };
}

async function newsLeads(topic, slug) {
  const researchPath = path.join(root, "scripts", "research.mjs");
  await run(process.execPath, [researchPath, topic, "--slug", slug, "--days", "2", "--no-people"], {
    cwd: root,
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const jsonPath = path.join(root, "episodes", slug, "research.json");
  const json = JSON.parse(await readFile(jsonPath, "utf8"));
  return { items: (json.news ?? []).slice(0, 10), digestPath: "episodes/" + slug + "/research.md" };
}

function newsSectionLines(leads) {
  const out = ["## Related breaking news (leads — verify on the page before use)", ""];
  if (!leads) {
    out.push("- News leads skipped (--no-news). Agent: use your own web search; never invent headlines.");
    return out;
  }
  if (leads.error) {
    out.push("- BLOCKED: news digest failed (" + leads.error + "). Agent: use your own web search; never invent headlines.");
    return out;
  }
  if (!leads.items?.length) {
    out.push("- No headlines returned. Agent: search again with different words (digest: " + leads.digestPath + ").");
    return out;
  }
  for (const n of leads.items) out.push("- " + (n.date ?? "") + " | " + (n.domain ?? "") + " | " + (n.title ?? "") + " | " + (n.url ?? ""));
  out.push("", "Full digest: " + leads.digestPath + ". Open the top 2–3 that directly explain today's move; add them to sources.md and run factcheck.");
  return out;
}

async function indiaBrief() {
  const L = [
    "# Market intel: India — " + date,
    "",
    "Generated by npm run market-intel (scripts/market-intel.mjs). Data sections are fetched live; news section is leads only. BLOCKED = that source failed today — never substitute or invent.",
    "",
    "## 1. What happened (index close)",
    "",
  ];
  let nseBySym = null;
  let nseError = null;
  for (let attempt = 1; attempt <= 2 && !nseBySym; attempt++) {
    try {
      const cookie = await bootstrapCookies("https://www.nseindia.com/", "NSE");
      const text = await fetchText("https://www.nseindia.com/api/allIndices", {
        headers: { "User-Agent": UA, Accept: "application/json", "Accept-Language": "en-US,en;q=0.9", Referer: "https://www.nseindia.com/", Cookie: cookie },
        timeoutMs: 20000,
        label: "NSE allIndices",
      });
      const json = JSON.parse(text);
      if (!Array.isArray(json.data)) throw new Error("NSE allIndices: unexpected response shape.");
      nseBySym = new Map(json.data.map((d) => [d.indexSymbol, d]));
    } catch (e) {
      nseError = e; // retry once with a fresh cookie bootstrap (same source, never a substitute)
    }
  }
  if (!nseBySym) L.push("- BLOCKED (NSE, after 1 retry): " + (nseError?.message ?? "unknown error"));

  if (nseBySym) {
    L.push("| Index | Last | Day % | As of |", "|---|---|---|---|");
    for (const sym of ["NIFTY 50", "NIFTY BANK", "INDIA VIX"]) {
      const r = nseBySym.get(sym);
      if (!r) L.push("| " + sym + " | BLOCKED: not in NSE response | | |");
      else L.push("| " + sym + " | " + r.last + " | " + pctFmt(num(r.percentChange)) + " | " + date + " |");
    }
    const nifty = nseBySym.get("NIFTY 50");
    L.push("", "## 2. Market breadth (Nifty 50 basket)", "");
    if (nifty && (nifty.advances !== undefined || nifty.declines !== undefined)) {
      L.push("- Advances: " + (nifty.advances ?? "n/a") + " | Declines: " + (nifty.declines ?? "n/a") + " | Unchanged: " + (nifty.unchanged ?? "n/a") + " of 50 stocks.");
      L.push("- Narration use: breadth above 30 advances = broad-based move; below 20 = narrow/leader-led move. Quote these exact counts; do not estimate.");
    } else {
      L.push("- BLOCKED: breadth fields missing in NSE response today.");
    }

    const SECTORS = ["NIFTY BANK", "NIFTY IT", "NIFTY PHARMA", "NIFTY AUTO", "NIFTY FMCG", "NIFTY METAL", "NIFTY REALTY", "NIFTY OIL AND GAS", "NIFTY HEALTHCARE", "NIFTY PSU BANK", "NIFTY MEDIA"];
    const ranked = SECTORS
      .map((s) => ({ sym: s, row: nseBySym.get(s) }))
      .filter((x) => x.row && num(x.row.percentChange) !== null)
      .sort((a, b) => num(b.row.percentChange) - num(a.row.percentChange));
    L.push("", "## 3. Sector impact (data-driven, NSE today %)", "");
    if (ranked.length) {
      L.push("Top 3 sectors:", "", "| Sector | Day % |", "|---|---|");
      for (const x of ranked.slice(0, 3)) L.push("| " + x.sym + " | " + pctFmt(num(x.row.percentChange)) + " |");
      L.push("", "Bottom 3 sectors:", "", "| Sector | Day % |", "|---|---|");
      for (const x of ranked.slice(-3).reverse()) L.push("| " + x.sym + " | " + pctFmt(num(x.row.percentChange)) + " |");
      L.push("", "Full sector list today: " + ranked.map((x) => x.sym + " " + pctFmt(num(x.row.percentChange))).join("; ") + ".");
      L.push("- Narration use: name the top and bottom sector with these exact percentages. Do not add other sectors or percentages from memory.");
    } else {
      L.push("- BLOCKED: no sector indices in NSE response today.");
    }
  } else {
    L.push("", "## 2. Market breadth (Nifty 50 basket)", "", "- BLOCKED: NSE unavailable (see section 1).", "", "## 3. Sector impact (data-driven, NSE today %)", "", "- BLOCKED: NSE unavailable (see section 1).");
  }

  // BSE Sensex
  try {
    const cookie = await bootstrapCookies("https://www.bseindia.com/", "BSE");
    const text = await fetchText("https://api.bseindia.com/BseIndiaAPI/api/getScripHeaderData/w?scripcode=1", {
      headers: { "User-Agent": UA, Accept: "application/json", Referer: "https://www.bseindia.com/", Cookie: cookie },
      timeoutMs: 20000,
      label: "BSE Sensex",
    });
    const json = JSON.parse(text);
    const cur = json?.CurrRate;
    if (!cur?.LTP) throw new Error("BSE Sensex: no CurrRate in response.");
    L.push("", "## 1b. Sensex (BSE)", "", "- BSE SENSEX last: " + cur.LTP + " (" + pctFmt(num(cur.PcChg)) + " today, change " + (cur.Chg ?? "n/a") + ").");
  } catch (e) {
    L.push("", "## 1b. Sensex (BSE)", "", "- BLOCKED (BSE): " + e.message);
  }

  // Currency + gold
  L.push("", "## 4. Currency & gold", "");
  try {
    const [eurInr, eurUsd] = await Promise.all([ecbLast("INR"), ecbLast("USD")]);
    const usdinr = eurInr.value / eurUsd.value;
    L.push("- USD/INR (derived from ECB EUR/INR " + eurInr.value + " / EUR/USD " + eurUsd.value + "): " + usdinr.toFixed(2) + " (as of " + eurInr.date + ").");
    try {
      const g = await goldSpot();
      const per10g = (g.price / 31.1034768) * usdinr * 10;
      L.push("- Gold spot: $" + g.price.toFixed(2) + "/oz; in India: Rs " + Math.round(per10g).toLocaleString("en-IN") + " per 10g (as of " + (g.date || date) + ").");
    } catch (e) {
      L.push("- BLOCKED (gold): " + e.message);
    }
  } catch (e) {
    L.push("- BLOCKED (USD/INR derived): " + e.message);
  }

  L.push("", "## 5. Related breaking news (leads — verify on the page before use)", "");
  return { lines: L, kind: "india" };
}

async function usBrief() {
  const L = [
    "# Market intel: USA — " + date,
    "",
    "Generated by npm run market-intel (scripts/market-intel.mjs). FRED has no sector/stock series: US sector and stock impact in section 3 must come from opened news sources (section 5 leads), never from memory.",
    "",
    "## 1. What happened (index close, FRED)",
    "",
  ];
  const fk = await fredKey();
  if (!fk.key) {
    L.push("- BLOCKED (FRED): missing FRED_API_KEY (checked environment and .env). US episode cannot be numbered today.");
  } else {
    L.push("| Series | Last | Day % | As of |", "|---|---|---|---|");
    for (const [sym, label] of [["SP500", "S&P 500"], ["NASDAQ100", "Nasdaq 100"], ["DJIA", "Dow Jones"], ["DGS10", "10Y yield (%)"]]) {
      try {
        const d = await fredLatest(sym, fk.key);
        L.push("| " + label + " | " + d.value + " | " + pctFmt(d.changePct) + " | " + d.date + " |");
      } catch (e) {
        L.push("| " + label + " | BLOCKED: " + e.message + " | | |");
      }
    }
    L.push("", "Key source: FRED (" + fk.from + "). Day % = last observation vs previous observation.");
  }

  L.push(
    "",
    "## 2. Market breadth",
    "",
    "- BLOCKED (data): no free keyless US breadth (advances/declines) source is wired up. Do not estimate breadth; if a headline source reports it, quote that source with attribution in sources.md, otherwise omit breadth from narration.",
    "",
    "## 3. Sector & stock impact (news-driven — agent fills from section 5)",
    "",
    "- No free sector/stock series in this repo (FRED/stooq keyless paths unavailable). The agent must name the most-impacted sector and the single most-impacted stock/company ONLY from an opened article (with its exact % move and date in sources.md). If no article verifies a mover %, omit the stock spotlight rather than guessing.",
    "",
    "## 4. Yield & dollar context",
    "",
    "- Use the DGS10 row above for the rate story (rising yield = pressure on growth/tech; falling yield = support). Attribute any Fed/yield claim to its opened source.",
    "",
  );
  return { lines: L, kind: "us" };
}

const CHECKLIST = [
  "",
  "## Agent checklist (mandatory before writing narration)",
  "",
  "- [ ] Trigger: main cause of today's move identified from an opened source (URL in sources.md); secondary cause if reported. No invented causation.",
  "- [ ] Sector impact: India — copy top/bottom sectors from section 3 exactly. USA — only from an opened article with % + date.",
  "- [ ] Stock spotlight: the single most-impacted stock/company with its move % and reason, from an opened source — or omit the item if unverified.",
  "- [ ] Breaking link: related same-day news (Fed/RBI decision, earnings, crude oil, FII/DII, global cue) with publisher + date in sources.md.",
  "- [ ] Every number in narration matches section 1/3/4 or an opened source; run npm run factcheck -- --slug <slug> before make.",
  "",
];

async function buildBrief(mkt) {
  const brief = mkt === "india" ? await indiaBrief() : await usBrief();
  let leads = null;
  if (!noNews) {
    const topic = mkt === "india" ? "Nifty Sensex India stock market today" : "S&P 500 Nasdaq Dow Jones stock market today";
    const slug = date + "/intel-" + mkt + "-" + date;
    try {
      leads = await newsLeads(topic, slug);
    } catch (e) {
      leads = { error: (e.message || "research failed").split("\n")[0].slice(0, 300) };
    }
  }
  const newsLines = newsSectionLines(leads);
  // indiaBrief already ends with its own news heading placeholder; drop it and use the shared section.
  const lines = brief.lines.filter((l) => !l.startsWith("## 5. Related breaking news"));
  // Renumber note: shared section is the news section for both briefs.
  const all = [...lines, ...newsLines, ...CHECKLIST];
  const fileName = mkt === "india" ? "market-intel-india.md" : "market-intel-us.md";
  const filePath = path.join(scoutDir, fileName);
  await writeFile(filePath, all.join("\n"), "utf8");
  const blocked = all.filter((l) => l.includes("BLOCKED")).length;
  console.log("  Intel brief (" + mkt + "): " + filePath.replace(root + "/", "") + " — " + blocked + " BLOCKED item(s), " + (leads?.items?.length ?? 0) + " news lead(s).");
  return filePath;
}

console.log("Market intel for " + date + " (market=" + market + (noNews ? ", no-news" : "") + ")");
if (market === "india" || market === "both") await buildBrief("india");
if (market === "us" || market === "both") await buildBrief("us");
console.log("Done. Next: npm run template -- finance-us <slug> / finance-india <slug>, then npm run fetch-data on each, fill scenes 2-4 from the intel brief, then npm run make.");
