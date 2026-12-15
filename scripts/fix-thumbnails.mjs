// Backfill: set the high-res portrait cover (.thumb-shorts.png) on already-published YouTube Shorts.
// Videos uploaded before the processing-wait fix got an auto-picked video frame as their cover because
// thumbnails.set was called before processing finished. No re-upload: uses the video id in publish.json.
// Usage: node scripts/fix-thumbnails.mjs [YYYY-MM-DD|<slug>|<slug-substring>] [--dry-run]
// With no filter, every episodes/<date>/<slug>/publish.json with a youtube id is fixed.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { outFile, relPath, root } from "./lib/media.mjs";
import { loadEnv, youtube } from "./lib/publish.mjs";

loadEnv();
const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const verifyOnly = args.includes("--verify-only");
const filter = args.find((a) => !a.startsWith("--")) ?? "";

const episodesRoot = path.join(root, "episodes");
const targets = [];
for (const date of readdirSync(episodesRoot, { withFileTypes: true })) {
  if (!date.isDirectory()) continue;
  const dateDir = path.join(episodesRoot, date.name);
  for (const slugDir of readdirSync(dateDir, { withFileTypes: true })) {
    if (!slugDir.isDirectory()) continue;
    const dir = path.join(dateDir, slugDir.name);
    const publishJson = path.join(dir, "publish.json");
    const episodeJson = path.join(dir, "episode.json");
    if (!existsSync(publishJson) || !existsSync(episodeJson)) continue;
    if (filter && !`${date.name}/${slugDir.name}`.includes(filter)) continue;
    targets.push({ publishJson, episodeJson });
  }
}
if (!targets.length) {
  console.log(filter ? `No published episodes match "${filter}".` : "No published episodes found.");
  process.exit(0);
}

let token = null;
let failed = 0;
for (const { publishJson, episodeJson } of targets) {
  const state = JSON.parse(readFileSync(publishJson, "utf8"));
  const id = state.youtube?.id;
  const label = relPath(path.dirname(publishJson));
  if (!id) {
    console.log(`- ${label}: skipped (no youtube id in publish.json)`);
    continue;
  }
  const thumb = outFile(episodeJson, ".thumb-shorts.png");
  if (verifyOnly) {
    try {
      token ??= await youtube.accessToken();
      const applied = await youtube.checkThumbnail(token, id);
      state.youtube = { ...state.youtube, thumbNotes: [applied ? "custom Shorts thumbnail applied" : "thumbnail set but Shorts variant (shortsAspectRatio) not confirmed yet; YouTube may still be propagating"] };
      writeFileSync(publishJson, `${JSON.stringify(state, null, 2)}\n`, "utf8");
      console.log(`- ${label}: ${applied ? "CONFIRMED custom Shorts thumbnail" : "NOT confirmed yet"} on https://www.youtube.com/shorts/${id}`);
      if (!applied) failed++;
    } catch (e) {
      failed++;
      console.error(`- ${label}: verify FAILED ${e.message}`);
    }
    continue;
  }
  if (dry) {
    console.log(`- ${label}: would set ${relPath(thumb)}${existsSync(thumb) ? "" : " (rendering it first)"} on https://www.youtube.com/shorts/${id}`);
    continue;
  }
  try {
    let cover = thumb;
    if (!existsSync(thumb)) {
      console.log(`- ${label}: rendering covers (${relPath(thumb)} missing)`);
      const r = spawnSync("node", ["scripts/make-thumbnail.mjs", relPath(episodeJson)], { cwd: root, stdio: "inherit" });
      if (r.status !== 0) {
        // Assets may have been cleaned since publish; the existing portrait cover still works as a Shorts thumbnail.
        const fallback = outFile(episodeJson, ".thumb.png");
        if (!existsSync(fallback)) throw new Error(`make-thumbnail failed (exit ${r.status}) and no existing .thumb.png`);
        console.log(`- ${label}: re-render failed; using existing ${relPath(fallback)}`);
        cover = fallback;
      }
    }
    token ??= await youtube.accessToken();
    const notes = await youtube.setThumbnail(token, id, cover);
    state.youtube = { ...state.youtube, thumbFixedAt: new Date().toISOString(), thumbNotes: notes };
    writeFileSync(publishJson, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    console.log(`- ${label}: cover fixed on https://www.youtube.com/shorts/${id}`);
    notes.forEach((n) => console.log(`    note: ${n}`));
  } catch (e) {
    failed++;
    console.error(`- ${label}: FAILED ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);
