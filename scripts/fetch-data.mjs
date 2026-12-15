// Fetches real market/macro data from free sources and writes it into the episode JSON.
// Usage: node scripts/fetch-data.mjs <episode.json> [--offline]
//   --offline  use only the cached raw responses (reproducible re-render)
// Sources: stooq (no key), ecb (no key), worldbank (no key), coingecko (no key), fred (FRED_API_KEY),
//   nse (no key, cookie bootstrap), bse (no key, cookie bootstrap), gold (no key, snapshot only),
//   derived (usdinr, gold_inr — computed from ecb/gold, no network call of its own).
// Raw responses are cached next to the episode: episodes/<slug>/data/ (or episodes/<name>.data/).
// Never invents numbers and never substitutes a different source on failure: on failure the script
// exits with a clear error naming the scene and the source that failed.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const input = args.find((a) => !a.startsWith("--"));
const offline = args.includes("--offline");
if (!input) {
  console.error("Usage: node scripts/fetch-data.mjs <episode.json> [--offline]");
  process.exit(1);
}
const file = path.resolve(input);
const ep = JSON.parse(await readFile(file, "utf8"));
const dataDir = /[\\/]episode\.json$/i.test(file)
  ? path.join(path.dirname(file), "data")
  : path.join(path.dirname(file), `${path.basename(file, ".json")}.data`);

const NAMES = {
  stooq: "Stooq",
  ecb: "ECB",
  worldbank: "World Bank",
  fred: "FRED",
  coingecko: "CoinGecko",
  nse: "NSE",
  bse: "BSE",
  gold: "Gold spot",
  derived: "Derived",
};
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const iso = (d) => d.toISOString().slice(0, 10);
const day = 86400000;

/** "5d" | "2w" | "3m" | "1y" -> observation count and calendar window. */
function parseRange(range = "5d") {
  const m = /^(\d+)([dwmy])$/i.exec(String(range).trim());
  if (!m) throw new Error(`Invalid range "${range}" (use e.g. 5d, 2w, 3m, 1y).`);
  const n = Number(m[1]);
  const u = m[2].toLowerCase();
  return {
    n,
    u,
    obs: { d: n, w: n * 5, m: n * 21, y: n * 252 }[u],
    calDays: { d: Math.ceil(n * 1.5) + 6, w: n * 7 + 4, m: n * 31 + 4, y: n * 366 + 4 }[u],
    cgDays: { d: n, w: n * 7, m: n * 30, y: n * 365 }[u],
  };
}

function parseCsv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [];
    let cur = "";
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ",") { cells.push(cur); cur = ""; }
      else cur += c;
    }
    cells.push(cur);
    rows.push(cells);
  }
  return rows;
}

/** Cookie bootstrap for nseindia.com / bseindia.com: both sites gate their JSON APIs behind a
 *  session cookie obtained by first requesting the plain homepage with browser-like headers.
 *  Cookies are cached per-process only (never written to disk) and re-bootstrapped on failure once. */
const cookieJars = {};
async function getCookies(key, homepageUrl) {
  if (cookieJars[key]) return cookieJars[key];
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 10000);
  try {
    const res = await fetch(homepageUrl, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
      signal: ac.signal,
    });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
    const cookie = setCookie.filter(Boolean).map((c) => c.split(";")[0]).join("; ");
    cookieJars[key] = cookie;
    return cookie;
  } finally {
    clearTimeout(t);
  }
}

/** Each source: request(spec) -> { url, ext, headers? }, parse(text, spec) -> { points:[{t,v}], label?, unit? } */
const sources = {
  stooq: {
    request(spec, r) {
      const now = new Date();
      const d1 = iso(new Date(now - r.calDays * day)).replace(/-/g, "");
      const d2 = iso(now).replace(/-/g, "");
      return { url: `https://stooq.com/q/d/l/?s=${encodeURIComponent(spec.symbol.toLowerCase())}&i=d&d1=${d1}&d2=${d2}`, ext: "csv" };
    },
    parse(text, spec) {
      if (!/^date,/i.test(text.trim())) {
        const blocked = /<html|javascript/i.test(text);
        throw new Error(
          blocked
            ? `Stooq blocks scripted downloads right now (browser check). Use source "fred" (free key) for indices, or "--offline" with a cached CSV.`
            : `Stooq returned no CSV for "${spec.symbol}": ${text.trim().slice(0, 120)}`,
        );
      }
      const [head, ...rows] = parseCsv(text);
      const di = head.findIndex((h) => /^date$/i.test(h));
      const ci = head.findIndex((h) => /^close$/i.test(h));
      return { points: rows.map((r) => ({ t: r[di], v: num(r[ci]) })), label: spec.symbol.toUpperCase() };
    },
  },
  ecb: {
    request(spec, r) {
      const sym = spec.symbol;
      let flow = "EXR";
      let key = sym;
      if (sym.includes("/")) [flow, key] = sym.split("/");
      else if (!sym.includes(".")) key = `D.${sym.toUpperCase()}.EUR.SP00.A`;
      const start = iso(new Date(Date.now() - r.calDays * day));
      return { url: `https://data-api.ecb.europa.eu/service/data/${flow}/${key}?startPeriod=${start}&format=csvdata`, ext: "csv" };
    },
    parse(text, spec) {
      const [head, ...rows] = parseCsv(text);
      const ti = head?.indexOf("TIME_PERIOD");
      const vi = head?.indexOf("OBS_VALUE");
      if (ti === undefined || ti < 0 || vi < 0) throw new Error(`ECB returned no data for "${spec.symbol}".`);
      const label = !spec.symbol.includes(".") && !spec.symbol.includes("/") ? `EUR/${spec.symbol.toUpperCase()}` : spec.symbol;
      return { points: rows.map((r) => ({ t: r[ti], v: num(r[vi]) })), label };
    },
  },
  worldbank: {
    request(spec, r) {
      const [country, indicator] = spec.symbol.split("/");
      if (!country || !indicator) throw new Error('World Bank symbol must be "<country>/<indicator>", e.g. "US/NY.GDP.MKTP.KD.ZG".');
      return { url: `https://api.worldbank.org/v2/country/${country}/indicator/${indicator}?format=json&per_page=${r.n + 8}`, ext: "json" };
    },
    parse(text, spec) {
      const json = JSON.parse(text);
      if (!Array.isArray(json) || !Array.isArray(json[1])) throw new Error(`World Bank returned no data for "${spec.symbol}".`);
      const rows = json[1];
      const points = rows.map((o) => ({ t: `${o.date}-12-31`, v: num(o.value), year: o.date }));
      return { points: points.sort((a, b) => a.t.localeCompare(b.t)), label: rows[0]?.indicator?.value, yearLabels: true };
    },
  },
  fred: {
    request(spec, r) {
      const key = process.env.FRED_API_KEY;
      if (!key) throw new Error("FRED needs a free API key: set $env:FRED_API_KEY (https://fredaccount.stlouisfed.org/apikeys).");
      const start = iso(new Date(Date.now() - r.calDays * day));
      return {
        url: `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(spec.symbol)}&api_key=${key}&file_type=json&observation_start=${start}`,
        ext: "json",
      };
    },
    parse(text, spec) {
      const json = JSON.parse(text);
      if (!Array.isArray(json.observations)) throw new Error(`FRED returned no data for "${spec.symbol}": ${json.error_message ?? ""}`);
      return { points: json.observations.map((o) => ({ t: o.date, v: num(o.value) })), label: spec.symbol };
    },
  },
  coingecko: {
    request(spec, r) {
      const cur = (spec.currency ?? "usd").toLowerCase();
      return {
        url: `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(spec.symbol.toLowerCase())}/market_chart?vs_currency=${cur}&days=${r.cgDays + 1}&interval=daily`,
        ext: "json",
      };
    },
    parse(text, spec) {
      const json = JSON.parse(text);
      if (!Array.isArray(json.prices)) throw new Error(`CoinGecko returned no data for "${spec.symbol}": ${text.slice(0, 120)}`);
      const byDay = new Map();
      for (const [ms, v] of json.prices) byDay.set(iso(new Date(ms)), v);
      return {
        points: [...byDay].map(([t, v]) => ({ t, v })),
        label: spec.symbol,
        unit: (spec.currency ?? "usd").toUpperCase(),
      };
    },
  },
  // NSE publicly serves live index data but blocks requests that don't look like a browser: it needs a
  // same-process cookie bootstrap (GET the homepage first) plus a realistic User-Agent/Referer. No fallback
  // on failure: if NSE blocks the bot (403) or times out, this throws and the scene is left unfilled.
  nse: {
    fixedSeries: true,
    async bootstrap() {
      return getCookies("nse", "https://www.nseindia.com/");
    },
    request(spec) {
      return { url: "https://www.nseindia.com/api/allIndices", ext: "json", needsCookies: true };
    },
    parse(text, spec) {
      const json = JSON.parse(text);
      if (!Array.isArray(json.data)) throw new Error(`NSE returned no index data (unexpected response shape).`);
      const row = json.data.find((d) => d.indexSymbol === spec.symbol || d.index === spec.symbol);
      if (!row) throw new Error(`NSE: index "${spec.symbol}" not found in allIndices (check the exact indexSymbol, e.g. "NIFTY 50").`);
      // NSE's allIndices gives only a handful of historical anchor points (not a daily series): build a
      // sparse 4-point series from what it actually returns, oldest to newest.
      const points = [
        row.date30dAgo && { t: toIso(row.date30dAgo), v: num(row.oneMonthAgoVal) },
        row.oneWeekAgo && { t: toIso(row.oneWeekAgo), v: num(row.oneWeekAgoVal) },
        row.previousDay && { t: toIso(row.previousDay), v: num(row.previousDayVal) },
        { t: iso(new Date()), v: num(row.last) },
      ].filter((p) => p && p.v !== null);
      return { points, label: row.index, unit: "" };
    },
  },
  // BSE Sensex, via BSE's public (keyless but bot-gated) scrip-header endpoint: same cookie-bootstrap
  // pattern as NSE. Verified working with a homepage warm-up + Referer header. No fallback on failure.
  bse: {
    fixedSeries: true,
    async bootstrap() {
      const res = await fetch("https://www.bseindia.com/", { headers: { "User-Agent": UA, Accept: "text/html" } });
      const raw = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie")];
      return raw.filter(Boolean).map((c) => c.split(";")[0]).join("; ");
    },
    request(spec) {
      // scripcode=1 is BSE SENSEX; other BSE scripcodes could be supported the same way.
      const scripcode = spec.symbol === "SENSEX" ? "1" : spec.symbol;
      return { url: `https://api.bseindia.com/BseIndiaAPI/api/getScripHeaderData/w?scripcode=${encodeURIComponent(scripcode)}`, ext: "json", needsCookies: true };
    },
    parse(text, spec) {
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(`BSE blocked the scripted request for "${spec.symbol}" (got an HTML page instead of JSON).`);
      }
      const cur = json?.CurrRate;
      if (!cur?.LTP) throw new Error(`BSE returned no data for "${spec.symbol}".`);
      const last = num(cur.LTP);
      const chg = num(cur.Chg);
      const prevClose = last !== null && chg !== null ? last - chg : null;
      const points = [prevClose !== null && { t: iso(new Date(Date.now() - day)), v: prevClose }, { t: iso(new Date()), v: last }].filter(Boolean);
      return { points, label: json?.Cmpname?.FullN ?? spec.symbol, unit: "" };
    },
  },
  // Live gold spot (XAU, USD/oz): keyless, no headers needed. Snapshot only (no history endpoint), so it
  // is only usable in stat/ticker scenes, never a "line" scene needing a trend.
  gold: {
    fixedSeries: true,
    singlePoint: true,
    request() {
      return { url: "https://api.gold-api.com/price/XAU", ext: "json" };
    },
    parse(text) {
      const json = JSON.parse(text);
      if (typeof json.price !== "number") throw new Error(`Gold spot: unexpected response shape.`);
      const t = (json.updatedAt ?? new Date().toISOString()).slice(0, 10);
      return { points: [{ t, v: json.price }], label: "Gold (XAU)", unit: "USD/oz" };
    },
  },
};

const num = (v) => {
  const n = Number(v);
  return v !== "" && v !== null && v !== undefined && v !== "." && Number.isFinite(n) ? n : null;
};
/** "12-Dec-2025" (NSE's date format) -> "2025-12-12". */
function toIso(d) {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(String(d).trim());
  if (!m) return String(d).slice(0, 10);
  const months = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
  return `${m[3]}-${months[m[2]] ?? "01"}-${m[1]}`;
}

/** Derived (no HTTP source of its own): computed from other sources' already-verified, non-fallback data. */
const derived = {
  async usdinr() {
    const eurinr = await load({ source: "ecb", symbol: "INR", range: "1m" });
    const eurusd = await load({ source: "ecb", symbol: "USD", range: "1m" });
    const byDate = new Map(eurusd.points.map((p) => [p.t, p.v]));
    const points = eurinr.points.filter((p) => byDate.has(p.t)).map((p) => ({ t: p.t, v: p.v / byDate.get(p.t) }));
    if (points.length < 2) throw new Error("USD/INR: could not align ECB EUR/INR and EUR/USD series on matching dates.");
    return { points, label: "USD/INR", unit: "INR" };
  },
  async gold_inr() {
    const goldUsd = await load({ source: "gold", symbol: "XAU" });
    const fx = await derived.usdinr();
    const usdinr = fx.points[fx.points.length - 1].v;
    const perOzUsd = goldUsd.points[0].v;
    const per10gInr = (perOzUsd / 31.1034768) * usdinr * 10;
    return { points: [{ t: goldUsd.points[0].t, v: Math.round(per10gInr * 100) / 100 }], label: "Gold (10g)", unit: "INR" };
  },
};

function fmt(n) {
  const a = Math.abs(n);
  const d = a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return n.toLocaleString("en-US", { minimumFractionDigits: a >= 1 ? 2 : 0, maximumFractionDigits: d });
}

const slugify = (s) => s.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "").toLowerCase();

async function load(spec) {
  if (spec.source === "derived") {
    const fn = derived[spec.symbol];
    if (!fn) throw new Error(`Unknown derived series "${spec.symbol}". Use: ${Object.keys(derived).join(", ")}.`);
    const parsed = await fn();
    const points = parsed.points.filter((p) => p.v !== null && p.t);
    if (!points.length) throw new Error(`Derived "${spec.symbol}": no data.`);
    const last = points[points.length - 1];
    return {
      label: parsed.label ?? spec.symbol,
      unit: spec.unit ?? parsed.unit ?? "",
      source: NAMES.derived,
      url: `derived:${spec.symbol}`,
      asOf: last.t.slice(0, 10),
      points,
      yearLabels: false,
      fromCache: false,
    };
  }
  const src = sources[spec.source];
  if (!src) throw new Error(`Unknown data source "${spec.source}". Use: ${Object.keys(sources).join(", ")}, derived.`);
  if (!spec.symbol) throw new Error(`Data spec for ${spec.source} is missing "symbol".`);
  const r = parseRange(spec.range);
  const req = src.request(spec, r);
  const cacheFile = path.join(dataDir, `${spec.source}-${slugify(spec.symbol)}-${spec.range ?? "5d"}${spec.currency ? `-${spec.currency}` : ""}.${req.ext}`);
  let text;
  let fromCache = false;
  if (!offline) {
    // Cookie-gated sources (nse/bse) get one retry with a fresh cookie bootstrap: same source,
    // never a substitute. Other sources fetch once, then fall back to this episode's cache.
    const maxAttempts = req.needsCookies ? 2 : 1;
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts && text === undefined; attempt++) {
      try {
        let cookie;
        if (req.needsCookies) {
          if (typeof src.bootstrap !== "function") throw new Error(`Source "${spec.source}" needs cookies but has no bootstrap().`);
          if (attempt > 1) delete cookieJars[spec.source];
          cookie = await src.bootstrap();
        }
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), 15000);
        let res;
        try {
          res = await fetch(req.url, {
            headers: {
              "User-Agent": req.needsCookies ? UA : "AIVideos/1.0 (+news-infographic)",
              Accept: req.needsCookies ? "application/json" : "*/*",
              ...(req.needsCookies ? { Referer: new URL(req.url).origin + "/", Cookie: cookie ?? "" } : {}),
            },
            signal: ac.signal,
          });
        } finally {
          clearTimeout(t);
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        text = await res.text();
        src.parse(text, spec); // validate before caching
        await mkdir(dataDir, { recursive: true });
        await writeFile(cacheFile, text, "utf8");
      } catch (e) {
        lastErr = e;
        text = undefined;
      }
    }
    if (text === undefined) console.warn(`warning: ${NAMES[spec.source]} ${spec.symbol}: fetch failed (${lastErr?.message}); trying cache.`);
  }
  if (text === undefined) {
    try {
      text = await readFile(cacheFile, "utf8");
      fromCache = true;
    } catch {
      throw new Error(`${NAMES[spec.source]} ${spec.symbol}: no data (fetch failed and no cache at ${path.relative(process.cwd(), cacheFile)}).`);
    }
  }
  const parsed = src.parse(text, spec);
  const points = src.fixedSeries
    ? parsed.points.filter((p) => p.v !== null && p.t)
    : parsed.points.filter((p) => p.v !== null && p.t).slice(-r.obs);
  const minPoints = src.singlePoint ? 1 : 2;
  if (points.length < minPoints) throw new Error(`${NAMES[spec.source]} ${spec.symbol}: fewer than ${minPoints} data point(s) returned.`);
  const last = points[points.length - 1];
  return {
    label: parsed.label ?? spec.symbol,
    unit: spec.unit ?? parsed.unit ?? "",
    source: NAMES[spec.source],
    url: req.url.replace(/api_key=[^&]+/, "api_key=***"),
    asOf: last.t.slice(0, 10),
    points,
    yearLabels: !!parsed.yearLabels,
    fromCache,
  };
}

const pct = (a, b) => (a === 0 ? 0 : Math.round(((b / a - 1) * 100) * 100) / 100);
const results = [];
let failures = 0;

for (const [i, scene] of (ep.scenes ?? []).entries()) {
  const at = `Scene ${i + 1}`;
  try {
    if (scene.data) {
      if (!["line", "chart", "stat"].includes(scene.kind)) throw new Error(`"data" is only supported on line, chart and stat scenes (got ${scene.kind}).`);
      const d = await load(scene.data);
      const pts = d.points;
      const shown = scene.kind === "chart" ? pts.slice(-5) : pts;
      scene.chartData = shown.map((p) => ({ label: d.yearLabels ? p.year : p.t.slice(0, 10), value: Math.round(p.v * 10000) / 10000 }));
      scene.value = fmt(pts[pts.length - 1].v);
      if (!scene.unit && d.unit) scene.unit = d.unit;
      scene.change = pct(pts[0].v, pts[pts.length - 1].v);
      scene.asOf = d.asOf;
      scene.sourceLabel = `${d.source} · ${d.asOf}`;
      results.push(`${at}: ${d.label} ${scene.value} (${scene.change >= 0 ? "+" : ""}${scene.change}%) as of ${d.asOf}${d.fromCache ? " [cache]" : ""}`);
    }
    if (scene.kind === "ticker") {
      if (!Array.isArray(scene.rows) || scene.rows.length < 2) throw new Error("ticker needs rows[] with 2-6 entries.");
      const names = new Set();
      let latest = "";
      for (const row of scene.rows) {
        if (!row.data) throw new Error(`ticker row "${row.name}" needs "data".`);
        const d = await load({ range: "1m", ...row.data });
        const p = d.points;
        row.value = `${row.data.unit ?? ""}${fmt(p[p.length - 1].v)}`.trim();
        // Single-snapshot sources (e.g. gold) have exactly one real point: show it with 0% change
        // rather than inventing a second value or a fake trend.
        row.change = p.length >= 2 ? pct(p[p.length - 2].v, p[p.length - 1].v) : 0;
        row.points = (p.length >= 2 ? p : [p[0], p[0]]).map((x) => Math.round(x.v * 10000) / 10000);
        row.asOf = d.asOf;
        names.add(d.source);
        if (d.asOf > latest) latest = d.asOf;
        results.push(`${at}: ${row.name} ${row.value} (${row.change >= 0 ? "+" : ""}${row.change}%) as of ${d.asOf}${d.fromCache ? " [cache]" : ""}`);
      }
      scene.asOf = latest;
      scene.sourceLabel = `${[...names].join(", ")} · ${latest}`;
    }
  } catch (e) {
    failures++;
    console.error(`error: ${at}: ${e.message}`);
  }
}

if (failures) {
  console.error(`${failures} data scene(s) failed; episode file left unchanged. Fix the spec, set keys, or use --offline with a cache.`);
  process.exitCode = 1;
} else if (results.length) {
  results.forEach((r) => console.log(r));
  await writeFile(file, `${JSON.stringify(ep, null, 2)}\n`, "utf8");
  console.log(`Data written to ${path.relative(process.cwd(), file)} (raw responses cached in ${path.relative(process.cwd(), dataDir)}).`);
} else {
  console.log("No data scenes; nothing to fetch.");
}





