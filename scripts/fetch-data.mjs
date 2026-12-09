// Fetches real market/macro data from free sources and writes it into the episode JSON.
// Usage: node scripts/fetch-data.mjs <episode.json> [--offline]
//   --offline  use only the cached raw responses (reproducible re-render)
// Sources: stooq (no key), ecb (no key), worldbank (no key), coingecko (no key), fred (FRED_API_KEY).
// Raw responses are cached next to the episode: episodes/<slug>/data/ (or episodes/<name>.data/).
// Never invents numbers: on failure the script exits with a clear error.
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

const NAMES = { stooq: "Stooq", ecb: "ECB", worldbank: "World Bank", fred: "FRED", coingecko: "CoinGecko" };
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

const num = (v) => {
  const n = Number(v);
  return v !== "" && v !== null && v !== undefined && v !== "." && Number.isFinite(n) ? n : null;
};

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
};

function fmt(n) {
  const a = Math.abs(n);
  const d = a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return n.toLocaleString("en-US", { minimumFractionDigits: a >= 1 ? 2 : 0, maximumFractionDigits: d });
}

const slugify = (s) => s.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "").toLowerCase();

async function load(spec) {
  const src = sources[spec.source];
  if (!src) throw new Error(`Unknown data source "${spec.source}". Use: ${Object.keys(sources).join(", ")}.`);
  if (!spec.symbol) throw new Error(`Data spec for ${spec.source} is missing "symbol".`);
  const r = parseRange(spec.range);
  const req = src.request(spec, r);
  const cacheFile = path.join(dataDir, `${spec.source}-${slugify(spec.symbol)}-${spec.range ?? "5d"}${spec.currency ? `-${spec.currency}` : ""}.${req.ext}`);
  let text;
  let fromCache = false;
  if (!offline) {
    try {
      const res = await fetch(req.url, { headers: { "User-Agent": "AIVideos/1.0 (+news-infographic)", Accept: "*/*" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
      src.parse(text, spec); // validate before caching
      await mkdir(dataDir, { recursive: true });
      await writeFile(cacheFile, text, "utf8");
    } catch (e) {
      console.warn(`warning: ${NAMES[spec.source]} ${spec.symbol}: fetch failed (${e.message}); trying cache.`);
      text = undefined;
    }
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
  const points = parsed.points.filter((p) => p.v !== null && p.t).slice(-r.obs);
  if (points.length < 2) throw new Error(`${NAMES[spec.source]} ${spec.symbol}: fewer than 2 data points returned.`);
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
        row.change = pct(p[p.length - 2].v, p[p.length - 1].v);
        row.points = p.map((x) => Math.round(x.v * 10000) / 10000);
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





