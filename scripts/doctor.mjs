// Environment check: Node, API keys, bundled tools, model caches, internet.
// Usage: node scripts/doctor.mjs   (exit code 1 only when something required is missing)
import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { exists, ffmpegPath, ffprobePath, findBlender, root } from "./lib/media.mjs";
import { loadEnv, platforms } from "./lib/publish.mjs";
import { spawnSync } from "node:child_process";

loadEnv(); // keys live in .env (git-ignored); without this the checks below always report "not set"

const rows = [];
const add = (level, name, detail) => rows.push({ level, name, detail });
const icon = { ok: "OK  ", warn: "WARN", fail: "FAIL" };

// Node
const major = Number(process.versions.node.split(".")[0]);
add(major >= 20 ? "ok" : "fail", "Node.js", `v${process.versions.node}${major >= 20 ? "" : " (need 20+)"}`);

// Dependencies and bundled binaries
add((await exists(path.join(root, "node_modules"))) ? "ok" : "fail", "node_modules", (await exists(path.join(root, "node_modules"))) ? "installed" : "run npm install");
for (const [name, bin] of [["ffmpeg", ffmpegPath], ["ffprobe", ffprobePath]]) {
  const r = spawnSync(bin, ["-version"], { encoding: "utf8" });
  add(r.status === 0 ? "ok" : "fail", name, r.status === 0 ? r.stdout.split("\n")[0].slice(0, 60) : "not runnable");
}
try {
  const pkg = JSON.parse(await readFile(path.join(root, "node_modules/@huggingface/transformers/package.json"), "utf8"));
  add(String(pkg.version).startsWith("3.") ? "ok" : "fail", "@huggingface/transformers", `${pkg.version}${String(pkg.version).startsWith("3.") ? "" : " (must stay on 3.x)"}`);
} catch {
  add("warn", "@huggingface/transformers", "not found");
}

// Keys (all optional, each unlocks a source)
const keys = [
  ["HF_TOKEN", "bigger free GPU quota for FLUX / Wan"],
  ["PEXELS_API_KEY", "stock video (Pexels)"],
  ["PIXABAY_API_KEY", "stock video (Pixabay)"],
  ["FRED_API_KEY", "finance index data (FRED); needed for the S&P 500 / Nasdaq scenes"],
];
for (const [k, why] of keys) add(process.env[k] ? "ok" : "warn", k, process.env[k] ? "set" : `not set: ${why}`);

// Publishing connections (all optional; each platform posts only when connected)
for (const [name, p] of Object.entries(platforms)) {
  const missing = p.missing();
  add(missing.length ? "warn" : "ok", `publish:${name}`, missing.length ? `not connected (missing ${missing.join(", ")})` : "connected");
}

// Model caches (downloaded on first use, so only informational)
const cacheRoots = [
  path.join(root, "node_modules/@huggingface/transformers/.cache"),
  path.join(os.homedir(), ".cache", "huggingface"),
];
const cached = async (needle) => {
  for (const dir of cacheRoots) {
    try {
      const walk = async (d, depth) => {
        for (const e of await readdir(d, { withFileTypes: true })) {
          if (e.name.toLowerCase().includes(needle)) return true;
          if (e.isDirectory() && depth < 3 && (await walk(path.join(d, e.name), depth + 1))) return true;
        }
        return false;
      };
      if (await walk(dir, 0)) return true;
    } catch {
      // directory missing
    }
  }
  return false;
};
for (const [label, needle] of [["Kokoro voice model", "kokoro"], ["Whisper (captions)", "whisper"], ["Depth Anything (parallax)", "depth"]])
  add((await cached(needle)) ? "ok" : "warn", label, (await cached(needle)) ? "cached" : "not cached yet; downloads on first use");

// Optional assets
const music = (await exists(path.join(root, "public/music"))) ? (await readdir(path.join(root, "public/music"))).filter((f) => f.endsWith(".mp3")).length : 0;
add(music ? "ok" : "warn", "Music library", music ? `${music} track(s)` : "empty: run npm run music (a synthesised bed is used meanwhile)");
add((await exists(path.join(root, "tools/realesrgan"))) ? "ok" : "warn", "Real-ESRGAN", (await exists(path.join(root, "tools/realesrgan"))) ? "installed" : "downloads on first upscale");
const blender = findBlender();
add(blender ? "ok" : "warn", "Blender (3D hero clips)", blender ? `${blender.version} at ${blender.bin}` : "not found: optional, brew install --cask blender (or set BLENDER_BIN)");

// Internet
const ping = async (name, url) => {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) });
    add(res.status < 500 ? "ok" : "warn", name, `HTTP ${res.status}`);
  } catch (e) {
    add("warn", name, `unreachable (${e.cause?.code ?? e.message})`);
  }
};
await ping("huggingface.co", "https://huggingface.co");
await ping("commons.wikimedia.org", "https://commons.wikimedia.org");
await ping("api.openverse.org", "https://api.openverse.org/v1/");
await ping("data-api.ecb.europa.eu", "https://data-api.ecb.europa.eu");

const w = Math.max(...rows.map((r) => r.name.length));
for (const r of rows) console.log(`${icon[r.level]}  ${r.name.padEnd(w)}  ${r.detail}`);
const fails = rows.filter((r) => r.level === "fail").length;
console.log(fails ? `\n${fails} required item(s) missing.` : "\nReady. Warnings only mean an optional source will use its fallback.");
process.exit(fails ? 1 : 0);

