// One command: fetch data -> validate -> visuals -> AI video -> upscale -> depth -> voiceover -> audio -> validate -> render -> thumbnails -> post.
// Usage: node scripts/make-episode.mjs <slug> [--no-ai] [--no-stock] [--no-photo] [--no-aivideo] [--no-upscale] [--force]
//        [--provider kokoro|edge|sapi|say] [--voice name] [--audio-dir dir] [--offline]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [slug, ...rest] = process.argv.slice(2);
if (!slug || slug.startsWith("--")) {
  console.error("Usage: node scripts/make-episode.mjs <slug> [--no-ai] [--no-stock] [--provider p] [--audio-dir d]");
  process.exit(1);
}
const episode = slug.endsWith(".json")
  ? slug
  : existsSync(path.join(root, `episodes/${slug}/episode.json`)) || !existsSync(path.join(root, `episodes/${slug}.json`))
    ? `episodes/${slug}/episode.json`
    : `episodes/${slug}.json`;
const outName = slug.endsWith(".json") ? path.basename(slug, ".json") : slug;

const visualFlags = rest.filter((a) => ["--no-ai", "--no-stock", "--no-photo", "--force"].includes(a));
const voiceArgs = [];
for (let i = 0; i < rest.length; i++) {
  if (["--provider", "--audio-dir", "--voice"].includes(rest[i])) voiceArgs.push(rest[i], rest[++i]);
}

const step = (title, cmd, args, { optional = false } = {}) => {
  console.log(`\n=== ${title} ===`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" && cmd === "npx" });
  if (r.status !== 0) {
    if (optional) {
      console.warn(`Optional step "${title}" failed (exit ${r.status}); continuing without it.`);
      return;
    }
    console.error(`Step failed: ${title}`);
    process.exit(r.status ?? 1);
  }
};

mkdirSync(path.join(root, "dist"), { recursive: true });
step("Fetch data", "node", ["scripts/fetch-data.mjs", episode, ...rest.filter((a) => a === "--offline")]);
step("Validate script", "node", ["scripts/validate-episode.mjs", episode]);
step("Visuals", "node", ["scripts/generate-visuals.mjs", episode, ...visualFlags]);
if (!rest.includes("--no-aivideo") && !rest.includes("--no-ai"))
  step("AI video hero shots", "node", ["scripts/generate-aivideo.mjs", episode, ...rest.filter((a) => a === "--force")], { optional: true });
if (!rest.includes("--no-upscale")) step("Upscale", "node", ["scripts/upscale.mjs", episode], { optional: true });
step("Parallax depth maps", "node", ["scripts/generate-depth.mjs", episode]);
step("Voiceover", "node", ["scripts/prepare-voiceover.mjs", episode, ...voiceArgs]);
step("Soundtrack", "node", ["scripts/make-audio.mjs", episode]);
step("Validate timing", "node", ["scripts/validate-episode.mjs", episode]);
step("Render", "npx", ["remotion", "render", "src/index.ts", "NewsExplainer", `dist/${outName}.mp4`, `--props=${episode}`, "--crf=22"]);
step("Thumbnails", "node", ["scripts/make-thumbnail.mjs", episode, outName]);
step("Post text", "node", ["scripts/make-post.mjs", episode]);
console.log(`\nDone: dist/${outName}.mp4, dist/${outName}.thumb.png, dist/${outName}.thumb-yt.png (+ post text next to the episode file)`);


