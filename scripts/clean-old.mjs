// Deletes date folders (YYYY-MM-DD) older than N days from public/episodes/, legacy dist/ and (with --episodes) episodes/
// (episodes/<date>/<slug>/ holds the episode plus its MP4, thumbnails and QA report).
// Usage: node scripts/clean-old.mjs [--days 7] [--episodes] [--yes]
//   Without --yes it only lists what would be deleted. Permanent content (music, sfx, templates, samples) is never touched.
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { exists, publicDir, root, today } from "./lib/media.mjs";

const args = process.argv.slice(2);
const di = args.indexOf("--days");
const days = di >= 0 ? Math.max(0, Number(args[di + 1])) : 7;
const yes = args.includes("--yes");
const dirs = [path.join(root, "dist")]; // public/episodes is a link to episodes/, so it is covered by --episodes
if (args.includes("--episodes")) dirs.push(path.join(root, "episodes"));

const cutoff = new Date(`${today()}T00:00:00`);
cutoff.setDate(cutoff.getDate() - days);
let count = 0;
for (const dir of dirs) {
  if (!(await exists(dir))) continue;
  for (const d of await readdir(dir)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || new Date(`${d}T00:00:00`) >= cutoff) continue;
    count++;
    const p = path.join(dir, d);
    console.log(`${yes ? "Deleting" : "Would delete"} ${path.relative(root, p)}`);
    if (yes) await rm(p, { recursive: true, force: true });
  }
}
console.log(count ? (yes ? "Done." : "Re-run with --yes to delete.") : `Nothing older than ${days} day(s).`);

