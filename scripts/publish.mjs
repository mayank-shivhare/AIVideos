// Publishes a rendered episode to YouTube Shorts, Instagram/Facebook Reels, Threads, TikTok and X using post.json (from make-post).
// Unconnected platforms (missing .env credentials) are skipped with the missing variable named.
// Usage: node scripts/publish.mjs <slug|episode.json> [--only youtube,instagram,facebook,threads,tiktok,x] [--privacy public|unlisted|private]
//        [--schedule 2026-12-10T09:00:00+05:30] [--dry-run] [--force]
//        node scripts/publish.mjs --pending [YYYY-MM-DD] [same flags]   (every rendered, unpublished episode of that day; default today)
//        node scripts/publish.mjs --status                              (which platforms are connected; no episode needed)
// State is kept in <episode folder>/publish.json so nothing is posted twice (override with --force).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { episodeDir, episodeNames, outFile, relPath, resolveEpisode, root } from "./lib/media.mjs";
import { loadEnv, platforms } from "./lib/publish.mjs";

loadEnv();
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const dry = flag("--dry-run");
const force = flag("--force");
const privacy = value("--privacy", "public");
const schedule = value("--schedule");
const only = (value("--only", "") || "").split(",").map((s) => s.trim()).filter(Boolean);
const wanted = Object.keys(platforms).filter((p) => !only.length || only.includes(p));
const unknown = only.filter((p) => !platforms[p]);
if (unknown.length) {
  console.error(`Unknown platform(s): ${unknown.join(", ")}. Known platforms: ${Object.keys(platforms).join(", ")}.`);
  process.exit(1);
}

// --status: which platforms are connected, without needing an episode (verification checklist step).
if (flag("--status")) {
  const authHint = {
    youtube: "npm run auth:youtube",
    facebook: "Meta System User token (README > Publishing)",
    instagram: "Meta System User token (README > Publishing)",
    threads: "npm run auth:threads",
    tiktok: "npm run auth:tiktok",
    x: "npm run auth:x",
  };
  for (const name of wanted) {
    const missing = platforms[name].missing();
    console.log(missing.length ? `- ${name}: not connected (missing ${missing.join(", ")}; ${authHint[name]})` : `- ${name}: connected`);
  }
  process.exit(0);
}

let targets = [];
if (flag("--pending")) {
  const next = args[args.indexOf("--pending") + 1];
  const date = next && /^\d{4}-\d{2}-\d{2}$/.test(next) ? next : new Date().toISOString().slice(0, 10);
  const day = path.join(root, "episodes", date);
  if (existsSync(day))
    targets = readdirSync(day)
      .filter((d) => existsSync(path.join(day, d, "episode.json")))
      .map((d) => `episodes/${date}/${d}/episode.json`);
} else {
  const slug = args.find((a, i) => !a.startsWith("--") && !["--only", "--privacy", "--schedule", "--pending"].includes(args[i - 1] ?? ""));
  if (!slug) {
    console.error("Usage: node scripts/publish.mjs <slug|episode.json> [--only youtube,instagram,facebook,threads,tiktok,x] [--privacy p] [--schedule iso] [--dry-run] [--force]");
    process.exit(1);
  }
  targets = [resolveEpisode(slug)];
}
if (!targets.length) {
  console.log("No episodes found.");
  process.exit(0);
}

let failed = 0;
for (const episode of targets) {
  const { base } = episodeNames(episode);
  const dir = episodeDir(episode);
  const video = outFile(episode, ".mp4");
  const postFile = path.join(dir, "post.json");
  console.log(`\n=== Publish ${base} ===`);
  if (!existsSync(video) || !existsSync(postFile)) {
    console.warn(`Skipped: needs ${relPath(video)} and post.json (run npm run make first).`);
    continue;
  }
  const post = JSON.parse(readFileSync(postFile, "utf8"));
  const ep = JSON.parse(readFileSync(path.join(root, episode), "utf8"));
  const aiUsed = (ep.scenes ?? []).some((s) => s.media?.aiGenerated);
  const statePath = path.join(dir, "publish.json");
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};

  for (const name of wanted) {
    const p = platforms[name];
    if (state[name]?.url && !force) {
      console.log(`- ${name}: already published (${state[name].url})`);
      continue;
    }
    const missing = p.missing();
    if (missing.length) {
      console.log(`- ${name}: not connected (missing ${missing.join(", ")})`);
      continue;
    }
    if (dry) {
      console.log(`- ${name}: would upload ${relPath(video)}${schedule ? ` (scheduled ${schedule})` : ""}`);
      continue;
    }
    try {
      const thumbShorts = outFile(episode, ".thumb-shorts.png");
      const r = await p.upload({
        video,
        // Portrait high-res cover for Shorts (9:16); fall back to the 1080x1920 portrait if not rendered yet.
        thumb: existsSync(thumbShorts) ? thumbShorts : outFile(episode, ".thumb.png"),
        post,
        privacy,
        publishAt: schedule,
        aiUsed,
        comment: post.pinnedComment,
      });
      state[name] = { id: r.id, url: r.url, at: new Date().toISOString(), notes: r.notes ?? [], ...(schedule ? { scheduled: schedule } : {}) };
      await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
      console.log(`- ${name}: published ${r.url}`);
      (r.notes ?? []).forEach((n) => console.log(`    note: ${n}`));
    } catch (e) {
      failed++;
      console.error(`- ${name}: FAILED ${e.message}`);
    }
  }
  // Platforms not in `wanted` are not reported here; connected ones were handled (or named as missing) above.
}
process.exit(failed ? 1 : 0);

