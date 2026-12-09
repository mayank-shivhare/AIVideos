// Downloads a small library of commercial-use music beds per content type into public/music/ (free, no key):
//   Openverse audio search (Freesound, Jamendo, ccMixter, Wikimedia) filtered to CC0 / Public Domain first, then CC BY.
//   Tracks are trimmed to <= 3 min, faded and loudness-levelled (-20 LUFS) to <type>-NN.mp3.
// Licences and credits go to public/music/credits.md (+ credits.json, which make-audio uses for the episode credits).
// Always listen before publishing and delete tracks you don't like; rerun to fill the gaps.
// Usage: node scripts/fetch-music.mjs [type ...] [--per-type 2] [--cc0-only] [--force]
import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { exists, probe, publicDir, runFfmpeg } from "./lib/media.mjs";

const TYPES = ["breaking", "geopolitics", "finance", "tech", "business", "howto", "facts"];
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const perIdx = args.indexOf("--per-type");
const perType = perIdx >= 0 ? Number(args[perIdx + 1]) : 2;
const types = args.filter((a, i) => TYPES.includes(a) && args[i - 1] !== "--per-type");
const wanted = types.length ? types : TYPES;
for (const a of args) {
  if (a.startsWith("--") && !["--per-type", "--cc0-only", "--force"].includes(a)) {
    console.error(`Unknown argument: ${a}\nUsage: node scripts/fetch-music.mjs [type ...] [--per-type 2] [--cc0-only] [--force]`);
    process.exit(1);
  }
}

// Search words per content type (instrumental beds that sit under a voice).
const QUERIES = {
  breaking: ["news background music", "tension music", "dramatic beat", "suspense background"],
  geopolitics: ["documentary music", "cinematic background", "dark ambient music", "thriller documentary"],
  finance: ["corporate music", "electronic background music", "technology background", "lofi background"],
  tech: ["technology background music", "electronic ambient", "futuristic music", "synth background"],
  business: ["corporate background music", "motivational corporate", "business presentation music", "light electronic background"],
  howto: ["upbeat background music", "lofi", "acoustic background music", "happy ukulele"],
  facts: ["ambient music", "inspiring music", "documentary background", "piano ambient"],
};
// Titles that are usually not music beds (speech, field recordings, single effects).
const REJECT = /\b(speech|interview|voice|vocals?|talk|podcast|ambience|ambiance|field ?recording|train|traffic|street|birds?|rain|crowd|noise|sfx|effect|hit|whoosh|rumble|engine|explosion|scream|heart ?beat|alarm|siren|test|sample pack|acapella)\b/i;
const LIKE = /\b(music|background|loop|soundtrack|theme|bed|beat|ambient|cinematic|documentary|corporate|lofi|piano|strings|inspir)/i;
const LICENCE_OK = flag("--cc0-only") ? ["cc0", "pdm"] : ["cc0", "pdm", "by"];

const musicDir = path.join(publicDir, "music");
await mkdir(musicDir, { recursive: true });
// One run at a time (parallel runs would overwrite each other's files and credits).
const lockPath = path.join(musicDir, ".fetch-music.lock");
if (await exists(lockPath)) {
  const pid = Number(await readFile(lockPath, "utf8"));
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch {
    // stale lock
  }
  if (alive) {
    console.error(`fetch-music is already running (pid ${pid}).`);
    process.exit(1);
  }
}
await writeFile(lockPath, String(process.pid));
const unlock = () => rm(lockPath, { force: true });
process.on("SIGINT", async () => {
  await unlock();
  process.exit(130);
});

const jsonPath = path.join(musicDir, "credits.json");
const credits = (await exists(jsonPath)) ? JSON.parse(await readFile(jsonPath, "utf8")) : {};
const usedIds = new Set(Object.values(credits).map((c) => c.id));

/** Writes credits.json + credits.md (called after every track, so an interrupted run keeps its credits). */
async function saveCredits() {
  const files = new Set(await readdir(musicDir));
  for (const f of Object.keys(credits)) if (!files.has(f)) delete credits[f];
  await writeFile(jsonPath, `${JSON.stringify(credits, null, 2)}\n`, "utf8");
  const md = Object.entries(credits)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([f, c]) => `- \`${f}\`: "${c.title}" by ${c.creator}, ${c.license} (${c.source}) - ${c.url}${c.attributionRequired ? " - attribution required" : ""}`);
  await writeFile(
    path.join(musicDir, "credits.md"),
    `# Music credits\n\nDownloaded by scripts/fetch-music.mjs (Openverse; commercial use and modification allowed).\nListen before publishing; delete any track you don't like and rerun to replace it.\n\n${md.join("\n")}\n`,
    "utf8",
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;
async function search(q) {
  const url =
    `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(q)}&license=${LICENCE_OK.join(",")}` +
    "&license_type=commercial,modification&page_size=20"; // anonymous limit is 20
  for (let attempt = 1; attempt <= 3; attempt++) {
    // Anonymous Openverse allows ~20 requests/minute: keep >= 3.5 s between calls, back off on 429.
    await sleep(Math.max(0, lastCall + 3500 - Date.now()));
    lastCall = Date.now();
    const res = await fetch(url, { headers: { "User-Agent": "AIVideos/2.0 (personal video project)" }, signal: AbortSignal.timeout(30000) });
    if (res.status === 429 && attempt < 3) {
      const wait = Math.min(90, Number(res.headers.get("retry-after")) || 30 * attempt);
      console.warn(`Openverse rate limit; waiting ${wait} s...`);
      await sleep(wait * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`Openverse HTTP ${res.status}`);
    return (await res.json()).results ?? [];
  }
  throw new Error("Openverse rate limit");
}

const score = (r) =>
  (["cc0", "pdm"].includes(r.license) ? 3 : 0) +
  (r.category === "music" ? 2 : 0) +
  (LIKE.test(r.title ?? "") ? 2 : 0) +
  (r.duration >= 90000 ? 1 : 0);

const tmp = path.join(os.tmpdir(), `aivideos-music-${process.pid}`);
await mkdir(tmp, { recursive: true });
let added = 0;

for (const type of wanted) {
  const have = (await readdir(musicDir)).filter((f) => f.startsWith(`${type}-`) && /\.(mp3|wav|ogg|m4a)$/i.test(f));
  if (flag("--force")) {
    for (const f of have) {
      await rm(path.join(musicDir, f), { force: true });
      delete credits[f];
    }
    have.length = 0;
  }
  let need = perType - have.length;
  if (need <= 0) {
    console.log(`${type}: already has ${have.length} track(s).`);
    continue;
  }
  const candidates = [];
  for (const q of QUERIES[type]) {
    try {
      for (const r of await search(q)) {
        if (usedIds.has(r.id) || candidates.some((c) => c.id === r.id)) continue;
        if (!LICENCE_OK.includes(r.license)) continue;
        if (!(r.duration >= 40000 && r.duration <= 600000)) continue;
        if (REJECT.test(r.title ?? "") || r.source === "wikimedia_audio") continue;
        if (r.mature) continue;
        candidates.push(r);
      }
    } catch (e) {
      console.warn(`${type}: search "${q}" failed (${e.message})`);
    }
  }
  candidates.sort((a, b) => score(b) - score(a));
  // Next unused file name (gaps from deleted tracks are refilled, existing files are never overwritten).
  const nextName = async () => {
    const taken = new Set(await readdir(musicDir));
    for (let k = 1; ; k++) {
      const f = `${type}-${String(k).padStart(2, "0")}.mp3`;
      if (!taken.has(f)) return f;
    }
  };
  for (const r of candidates) {
    if (need <= 0) break;
    const file = await nextName();
    const raw = path.join(tmp, `${r.id}.bin`);
    try {
      const res = await fetch(r.url, { headers: { "User-Agent": "AIVideos/2.0" }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`download HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100000) throw new Error("file too small");
      await writeFile(raw, buf);
      const len = Math.min(180, (r.duration ?? 180000) / 1000);
      runFfmpeg([
        "-i", raw, "-t", String(len), "-vn",
        "-af", `afade=t=in:d=0.5,afade=t=out:st=${Math.max(0, len - 3)}:d=3,loudnorm=I=-20:TP=-2:LRA=11`,
        "-ar", "48000", "-ac", "2", "-c:a", "libmp3lame", "-b:a", "192k", path.join(musicDir, file),
      ]);
      const secs = probe(path.join(musicDir, file)).seconds;
      if (secs < 30) throw new Error(`only ${secs.toFixed(0)} s after conversion`);
      const licence =
        r.license === "pdm" ? "Public Domain Mark" : r.license === "cc0" ? "CC0 1.0" : `CC ${r.license.toUpperCase()} ${r.license_version ?? ""}`.trim();
      credits[file] = {
        id: r.id,
        title: r.title,
        creator: r.creator || "unknown",
        license: licence,
        attributionRequired: r.license === "by",
        source: r.source,
        url: r.foreign_landing_url || r.url,
        licenseUrl: r.license_url,
      };
      usedIds.add(r.id);
      await saveCredits();
      console.log(`${type}: ${file} <- "${r.title}" by ${r.creator} (${licence}, ${r.source}, ${secs.toFixed(0)} s)`);
      need--;
      added++;
    } catch (e) {
      await rm(path.join(musicDir, file), { force: true });
      console.warn(`${type}: skipped "${r.title}" (${e.message})`);
    } finally {
      await rm(raw, { force: true });
    }
  }
  if (need > 0) console.warn(`${type}: only found ${perType - need} of ${perType} track(s).`);
}
await rm(tmp, { recursive: true, force: true });
await saveCredits(); // also drops credits of tracks you deleted after listening
await unlock();
console.log(`Music library: ${added} new track(s); ${Object.keys(credits).length} total. Credits: public/music/credits.md`);



