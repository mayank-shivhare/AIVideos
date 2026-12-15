// Renders cover images: <name>.thumb.png (1080x1920), <name>.thumb-shorts.png (2160x3840, YouTube Shorts custom cover)
// and <name>.thumb-yt.png (1280x720) into the episode folder.
// Usage: node scripts/make-thumbnail.mjs <episode.json> [outBase]
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { outFile, relPath, root } from "./lib/media.mjs";

const [episode, outArg] = process.argv.slice(2);
if (!episode) {
  console.error("Usage: node scripts/make-thumbnail.mjs <episode.json> [outBase]");
  process.exit(1);
}
// Default output: episodes/<YYYY-MM-DD>/<name>/<name>.thumb*.png. Optional outBase = root-relative path without suffix.
const target = (suffix) => (outArg ? path.resolve(root, `${outArg}${suffix}`) : outFile(episode, suffix));

const targets = [
  ["Thumbnail", target(".thumb.png")],
  ["ThumbnailShorts", target(".thumb-shorts.png")],
  ["ThumbnailYT", target(".thumb-yt.png")],
];
for (const [comp, abs] of targets) {
  mkdirSync(path.dirname(abs), { recursive: true });
  const out = relPath(abs);
  const r = spawnSync("npx", ["remotion", "still", "src/index.ts", comp, out, `--props=${episode}`], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (r.status !== 0) {
    console.error(`Thumbnail step failed: ${comp}`);
    process.exit(r.status ?? 1);
  }
  console.log(`Wrote ${out}`);
}

