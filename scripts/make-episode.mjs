// One command: fetch data -> validate -> fact check -> duplicate warning -> visuals -> Blender 3D -> AI video -> upscale -> depth -> voiceover -> audio -> validate -> render -> thumbnails -> post.
// Usage: node scripts/make-episode.mjs <slug> [--no-ai] [--no-stock] [--no-photo] [--no-aivideo] [--no-blender] [--no-upscale] [--force]
//        [--provider kokoro|edge|sapi|say] [--voice name] [--audio-dir dir] [--offline] [--skip-factcheck] [--accept-factcheck]
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { episodeDir, episodeNames, outFile, relPath, resolveEpisode, root } from "./lib/media.mjs";
import { reviewEpisode } from "./lib/review.mjs";

const [slug, ...rest] = process.argv.slice(2);
if (!slug || slug.startsWith("--")) {
  console.error("Usage: node scripts/make-episode.mjs <slug> [--no-ai] [--no-stock] [--provider p] [--audio-dir d]");
  process.exit(1);
}
const episode = resolveEpisode(slug);
const outName = episodeNames(episode).slug;
const rel = (suffix) => relPath(outFile(episode, suffix));

const visualFlags = rest.filter((a) => ["--no-ai", "--no-stock", "--no-photo", "--force"].includes(a));
const voiceArgs = [];
for (let i = 0; i < rest.length; i++) {
  if (["--provider", "--audio-dir", "--voice"].includes(rest[i])) voiceArgs.push(rest[i], rest[++i]);
}

const skipReview = rest.includes("--skip-review");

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
step("Validate script", "node", ["scripts/validate-episode.mjs", episode, "--pre-visuals"]);

// Fact-check gate (episodes with an evidence ledger): blocks disputed/no-coverage stories and failing ledgers.
// Skip with --skip-factcheck (or --offline); after a human has reviewed factcheck.md, override with --accept-factcheck.
const epDir = path.dirname(path.join(root, episode));
if (!rest.includes("--skip-factcheck") && !rest.includes("--offline") && existsSync(path.join(epDir, "sources.md"))) {
  console.log("\n=== Fact check ===");
  const r = spawnSync("node", ["scripts/factcheck.mjs", "--slug", episode, "--days", "30"], { cwd: root, stdio: "inherit" });
  if (r.status !== 0) {
    if (rest.includes("--accept-factcheck")) console.warn("Fact check did not pass; continuing because --accept-factcheck was given.");
    else {
      console.error(`Fact check did not pass (see ${relPath(path.join(epDir, "factcheck.md"))}). Fix sources.md / drop the story, or rerun with --accept-factcheck after review.`);
      process.exit(2);
    }
  }
}
// Duplicate warning (never blocks): another episode on the same story?
{
  const ep = JSON.parse(readFileSync(path.join(root, episode), "utf8"));
  const r = spawnSync("node", ["scripts/check-duplicate.mjs", ep.title ?? outName, "--slug", outName], { cwd: root, encoding: "utf8" });
  if (r.status === 2) console.warn(`\n=== Duplicate warning ===\n${r.stdout.trim()}\n`);
}
step("Visuals", "node", ["scripts/generate-visuals.mjs", episode, ...visualFlags]);
if (!rest.includes("--no-blender"))
  step("Blender 3D hero shots", "node", ["scripts/generate-blender.mjs", episode, ...rest.filter((a) => a === "--force")], { optional: true });
if (!rest.includes("--no-aivideo") && !rest.includes("--no-ai"))
  step("AI video hero shots", "node", ["scripts/generate-aivideo.mjs", episode, ...rest.filter((a) => a === "--force")], { optional: true });
if (!rest.includes("--no-upscale")) step("Upscale", "node", ["scripts/upscale.mjs", episode], { optional: true });
step("Parallax depth maps", "node", ["scripts/generate-depth.mjs", episode]);
step("Voiceover", "node", ["scripts/prepare-voiceover.mjs", episode, ...voiceArgs]);
step("Soundtrack", "node", ["scripts/make-audio.mjs", episode]);
step("Validate timing", "node", ["scripts/validate-episode.mjs", episode]);
if (!skipReview) {
  console.log("\n=== Editorial Review (pre-render) ===");
  const ep = JSON.parse(readFileSync(path.join(root, episode), "utf8"));
  const review = reviewEpisode(ep);
  if (!review.passed) {
    console.error("Pre-render editorial review failed. Fix issues and re-run, or use --skip-review to bypass.");
    process.exit(1);
  }
  console.log("Pre-render editorial review passed.");
}
step("Render", "npx", ["remotion", "render", "src/index.ts", "NewsExplainer", rel(".mp4"), `--props=${episode}`, "--crf=22"]);
if (!skipReview) {
  console.log("\n=== Editorial Review (post-render) ===");
  const r = spawnSync("node", ["scripts/review-episode.mjs", episode, "--post-render"], { cwd: root, stdio: "inherit" });
  if (r.status !== 0) {
    console.error("Post-render editorial review failed. Fix issues and re-run render, or use --skip-review to bypass.");
    process.exit(1);
  }
  console.log("Post-render editorial review passed.");
}
step("Thumbnails", "node", ["scripts/make-thumbnail.mjs", episode]);
step("Post text", "node", ["scripts/make-post.mjs", episode]);
// Optional auto-publish: --publish [--only youtube,instagram,facebook,threads,tiktok,x] [--privacy p] [--schedule iso] [--dry-run]
if (rest.includes("--publish")) {
  const pub = [];
  for (let i = 0; i < rest.length; i++) {
    if (["--only", "--privacy", "--schedule"].includes(rest[i])) pub.push(rest[i], rest[++i]);
    else if (rest[i] === "--dry-run") pub.push("--dry-run");
  }
  step("Publish", "node", ["scripts/publish.mjs", episode, ...pub], { optional: true });
}
console.log(`\nDone: ${rel(".mp4")}, ${rel(".thumb.png")}, ${rel(".thumb-yt.png")} (+ post text in the same folder)`);
console.log(`Episode folder: ${relPath(episodeDir(episode))}/`);
console.log(`Render inputs (images/audio): public/episodes/${outName}/`);


