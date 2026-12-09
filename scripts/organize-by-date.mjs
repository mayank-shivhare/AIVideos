// Moves old, undated per-video content into date folders (one-off migration, safe to re-run):
//   episodes/<slug>/            -> episodes/<date>/<slug>/
//   public/episodes/<slug>/     -> public/episodes/<date>/<slug>/
//   dist/<slug>.*               -> dist/<date>/<slug>.*
//   dist/<date>/<slug>.*        -> episodes/<date>/<slug>/<slug>.*   (MP4, thumbnails, QA report live with the episode)
// and rewrites "episodes/<slug>/..." media paths inside the episode JSON. Flat episodes (episodes/<name>.json, e.g. the
// sample) stay where they are (they are permanent inputs); only their generated files are moved.
// <date> = creation date of the episode's generated content (YYYY-MM-DD, local time).
// Usage: node scripts/organize-by-date.mjs [--dry-run]
import { readdir, readFile, writeFile, rename, mkdir, stat, rmdir } from "node:fs/promises";
import path from "node:path";
import { exists, publicDir, root } from "./lib/media.mjs";

const dry = process.argv.includes("--dry-run");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const episodesDir = path.join(root, "episodes");
const distDir = path.join(root, "dist");
const pubEpisodes = episodesDir; // public/episodes is a link to episodes/: generated media lives in the episode folder
const p2 = (n) => String(n).padStart(2, "0");
const dateOf = async (p) => {
  const s = await stat(p);
  const d = s.birthtimeMs ? s.birthtime : s.mtime;
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};
const move = async (from, to) => {
  if (!(await exists(from))) return;
  if (await exists(to)) return console.warn(`skip (exists): ${path.relative(root, to)}`);
  console.log(`${dry ? "[dry] " : ""}${path.relative(root, from)} -> ${path.relative(root, to)}`);
  if (dry) return;
  await mkdir(path.dirname(to), { recursive: true });
  await rename(from, to);
};
const rewrite = async (jsonFile, slug, date) => {
  if (dry || !(await exists(jsonFile))) return;
  const text = await readFile(jsonFile, "utf8");
  const next = text.split(`"episodes/${slug}/`).join(`"episodes/${date}/${slug}/`);
  if (next !== text) await writeFile(jsonFile, next, "utf8");
};
const moveDist = async (slug, date) => {
  if (!(await exists(distDir))) return;
  for (const f of await readdir(distDir)) {
    if (f.startsWith(`${slug}.`)) await move(path.join(distDir, f), path.join(distDir, date, f));
  }
};

const entries = await readdir(episodesDir, { withFileTypes: true });
// 1) Folder episodes: episodes/<slug>/episode.json
for (const e of entries) {
  if (!e.isDirectory() || DATE_RE.test(e.name) || e.name === "templates") continue;
  const dir = path.join(episodesDir, e.name);
  if (!(await exists(path.join(dir, "episode.json")))) continue;
  const slug = e.name;
  const pub = path.join(pubEpisodes, slug);
  const date = await dateOf((await exists(pub)) ? pub : dir);
  await move(pub, path.join(pubEpisodes, date, slug));
  await moveDist(slug, date);
  await move(dir, path.join(episodesDir, date, slug));
  await rewrite(path.join(episodesDir, dry ? "" : date, slug, "episode.json"), slug, date);
}
// 2) Flat episodes: episodes/<name>.json (input stays, generated files move)
for (const e of entries) {
  if (!e.isFile() || !e.name.endsWith(".json")) continue;
  const slug = path.basename(e.name, ".json");
  const pub = path.join(pubEpisodes, slug);
  const hasDist = (await exists(distDir)) && (await readdir(distDir)).some((f) => f.startsWith(`${slug}.`));
  if (!(await exists(pub)) && !hasDist) continue;
  const date = await dateOf((await exists(pub)) ? pub : path.join(episodesDir, e.name));
  await move(pub, path.join(pubEpisodes, date, slug));
  await moveDist(slug, date);
  await rewrite(path.join(episodesDir, e.name), slug, date);
}
// 3) Rendered outputs: dist/<date>/<slug>.* -> episodes/<date>/<slug>/<slug>.* (one folder per video)
if (await exists(distDir)) {
  for (const date of await readdir(distDir)) {
    const dDir = path.join(distDir, date);
    if (!DATE_RE.test(date) || !(await stat(dDir)).isDirectory()) continue;
    for (const f of await readdir(dDir)) {
      const slug = f.split(".")[0];
      if (!slug) continue;
      await move(path.join(dDir, f), path.join(episodesDir, date, slug, f));
    }
    if (!dry && !(await readdir(dDir)).length) await rmdir(dDir);
  }
  if (!dry && !(await readdir(distDir)).length) await rmdir(distDir);
}
console.log(dry ? "Dry run done (nothing moved)." : "Done.");

