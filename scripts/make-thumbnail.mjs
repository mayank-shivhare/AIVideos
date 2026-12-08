// Renders cover images: <out>.thumb.png (1080x1920) and <out>.thumb-yt.png (1280x720) into dist/.
// Usage: node scripts/make-thumbnail.mjs <episode.json> [outName]
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [episode, outArg] = process.argv.slice(2);
if (!episode) {
  console.error("Usage: node scripts/make-thumbnail.mjs <episode.json> [outName]");
  process.exit(1);
}
const outName = outArg ?? path.basename(episode, ".json");
mkdirSync(path.join(root, "dist"), { recursive: true });

const targets = [
  ["Thumbnail", `dist/${outName}.thumb.png`],
  ["ThumbnailYT", `dist/${outName}.thumb-yt.png`],
];
for (const [comp, out] of targets) {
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

