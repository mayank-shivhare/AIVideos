// One command: fetch data -> validate -> visuals -> AI video -> upscale -> depth -> voiceover -> audio -> validate -> render -> thumbnails -> post.
// Usage: node scripts/make-episode.mjs <slug> [--no-ai] [--no-stock] [--no-photo] [--no-aivideo] [--no-upscale] [--force]
//        [--provider kokoro|edge|sapi|say] [--voice name] [--audio-dir dir] [--offline]
import { spawnSync } from "node:child_process";
import { episodeDir, episodeNames, outFile, relPath, resolveEpisode, root } from "./lib/media.mjs";

const [slug, ...rest] = process.argv.slice(2);
if (!slug || slug.startsWith("--")) {
  console.error("Usage: node scripts/make-episode.mjs <slug> [--no-ai] [--no-stock] [--provider p] [--audio-dir d]");
  process.exit(1);
}
const episode = resolveEpisode(slug);
// All outputs live next to the episode: episodes/<YYYY-MM-DD>/<name>/<name>.mp4 (date of the episode folder, else today).
const outName = episodeNames(episode).slug;
const rel = (suffix) => relPath(outFile(episode, suffix));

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
step("Render", "npx", ["remotion", "render", "src/index.ts", "NewsExplainer", rel(".mp4"), `--props=${episode}`, "--crf=22"]);
step("Thumbnails", "node", ["scripts/make-thumbnail.mjs", episode]);
step("Post text", "node", ["scripts/make-post.mjs", episode]);
console.log(`\nDone: ${rel(".mp4")}, ${rel(".thumb.png")}, ${rel(".thumb-yt.png")} (+ post text in the same folder)`);
console.log(`Episode folder: ${relPath(episodeDir(episode))}/`);
console.log(`Render inputs (images/audio): public/episodes/${outName}/`);


