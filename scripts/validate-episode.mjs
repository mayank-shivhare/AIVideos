// Checks an episode JSON before/after voiceover. Exit code 1 on errors.
import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { languageInfo, languages } from "./lib/languages.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2];
if (!input) {
  console.error("Usage: node scripts/validate-episode.mjs <episode.json>");
  process.exit(1);
}
const ep = JSON.parse(await readFile(path.resolve(input), "utf8"));
const errors = [];
const warns = [];
const kinds = ["stat", "timeline", "compare", "bullets", "chart", "map", "line", "ticker"];
const dataSources = ["stooq", "ecb", "worldbank", "fred", "coingecko", "nse", "bse", "gold", "derived"];
const types = ["breaking", "geopolitics", "finance", "tech", "business", "howto", "facts"];
const exists = (p) => access(p).then(() => true, () => false);

for (const f of ["title", "subtitle", "accent"]) if (!ep[f]) errors.push(`Missing "${f}".`);
if (ep.contentType && !types.includes(ep.contentType)) errors.push(`contentType must be one of ${types.join(", ")}.`);
if (ep.language !== undefined && !languageInfo(ep.language)) errors.push(`language "${ep.language}" is not supported. Use one of: ${Object.keys(languages).join(", ")}.`);
if (ep.visualStyle !== undefined && (typeof ep.visualStyle !== "string" || !ep.visualStyle.trim())) errors.push("visualStyle must be a non-empty string.");
if (!Array.isArray(ep.scenes) || !ep.scenes.length) errors.push("Needs at least one scene.");
if (ep.thumbnail !== undefined) {
  const t = ep.thumbnail;
  if (typeof t !== "object" || t === null) errors.push('"thumbnail" must be an object { text?, sceneIndex? }.');
  else {
    if (t.text !== undefined && (typeof t.text !== "string" || !t.text.trim())) errors.push("thumbnail.text must be a non-empty string.");
    else if (t.text && t.text.trim().split(/\s+/).length > 6) warns.push("thumbnail.text is long; keep it to 3-6 words.");
    if (t.sceneIndex !== undefined && !(Number.isInteger(t.sceneIndex) && t.sceneIndex >= 0 && t.sceneIndex < (ep.scenes?.length ?? 0)))
      errors.push("thumbnail.sceneIndex must be a valid 0-based scene index.");
  }
}

// Social post copy (written by the agent, used by make-post.mjs). Optional but recommended.
if (ep.social === undefined) warns.push('No "social" block: post.md will use auto-generated titles/captions. Add one (see agent file, step 4b).');
else if (typeof ep.social !== "object" || ep.social === null) errors.push('"social" must be an object.');
else {
  const so = ep.social;
  const str = (v) => (typeof v === "string" ? v : "");
  const isTags = (v) => v === undefined || (Array.isArray(v) && v.every((t) => typeof t === "string"));
  const ytTitle = str(so.youtube?.title);
  if (so.youtube?.title !== undefined && !ytTitle.trim()) errors.push("social.youtube.title must be a non-empty string.");
  if (ytTitle.length > 100) errors.push(`social.youtube.title is ${ytTitle.length} chars (YouTube max 100).`);
  else if (ytTitle.length > 60) warns.push(`social.youtube.title is ${ytTitle.length} chars; keep it <= 60 so it is not cut off.`);
  if (/[<>]/.test(ytTitle)) errors.push("social.youtube.title must not contain < or > (YouTube rejects them).");
  if (str(so.youtube?.description).length > 4500) errors.push("social.youtube.description is over 4500 chars (5000 max incl. sources/credits).");
  if (str(so.instagram?.caption).length > 2000) errors.push("social.instagram.caption is over 2000 chars (2200 max incl. sources/hashtags).");
  if (str(so.tiktok?.caption).length > 2000) errors.push("social.tiktok.caption is over 2000 chars.");
  if (str(so.x?.text).length > 250) errors.push("social.x.text is over 250 chars (280 max incl. hashtags).");
  if (str(so.threads?.text).length > 450) errors.push("social.threads.text is over 450 chars (500 max incl. hashtags).");
  for (const p of ["youtube", "instagram", "tiktok", "facebook", "threads", "x"]) {
    if (!isTags(so[p]?.hashtags)) errors.push(`social.${p}.hashtags must be an array of strings.`);
    else if ((so[p]?.hashtags?.length ?? 0) > 15) warns.push(`social.${p}.hashtags has ${so[p].hashtags.length} tags; 3-8 focused tags work better.`);
  }
  if (!isTags(so.youtube?.tags)) errors.push("social.youtube.tags must be an array of strings.");
  const allCopy = JSON.stringify(so);
  if (/YYYY-MM-DD|\bTODO\b|\[topic\]|lorem ipsum/i.test(allCopy)) errors.push("social still has placeholder text; write the real post copy.");
}

let words = 0;
const visuals = ["photo", "video", "ai", "aivideo", "blender"];
const blenderTemplates = ["chart3d", "globe", "line3d"];
const heroes = (ep.scenes ?? []).filter((s) => s.visual === "aivideo").length;
if (heroes > 2) warns.push(`${heroes} "aivideo" scenes; only the first 2 are animated (GPU quota). Use 1-2 hero shots.`);
const blenderHeroes = (ep.scenes ?? []).filter((s) => s.visual === "blender").length;
if (blenderHeroes > 2) warns.push(`${blenderHeroes} "blender" scenes; only the first 2 are rendered (render time). Use 1-2 hero shots.`);
const preVisuals = process.argv.includes("--pre-visuals");
for (const [i, s] of (ep.scenes ?? []).entries()) {
    const at = `Scene ${i + 1}`;
    // Every scene must resolve to an image (no gradient-backdrop fallback allowed). Skipped only for
    // the pre-visuals validate in make-episode.mjs (media is written by generate-visuals afterwards);
    // the post-visuals validate and standalone runs still enforce it.
    if (!preVisuals && (!s.media || s.media.type !== "image"))
      errors.push(`${at}: every scene must have a real image (media.type "image"); gradient-backdrop fallback is rejected.`);
    if (!preVisuals && s.visual === "none")
      errors.push(`${at}: visual "none" is rejected; every scene needs an image.`);
    if (s.visual !== undefined && !visuals.includes(s.visual)) errors.push(`${at}: visual must be one of ${visuals.join(", ")}.`);
  if (s.visual === "aivideo" && !s.imagePrompt && !(s.animatePhoto && s.photoQuery))
    errors.push(`${at}: "aivideo" needs an imagePrompt (the still to animate), or animatePhoto + photoQuery.`);
  if (s.visual === "blender") {
    const template = s.blender?.template || (s.kind === "map" ? "globe" : s.kind === "line" ? "line3d" : "chart3d");
    if (s.blender?.template !== undefined && !blenderTemplates.includes(s.blender.template))
      errors.push(`${at}: blender.template must be one of ${blenderTemplates.join(", ")}.`);
    if (s.blender?.seconds !== undefined && !(s.blender.seconds >= 1 && s.blender.seconds <= 10))
      errors.push(`${at}: blender.seconds must be between 1 and 10.`);
    if (template !== "globe" && !(s.chartData?.length >= 2) && !s.data)
      errors.push(`${at}: "blender" ${template} needs 2+ chartData entries (run fetch-data for data scenes).`);
    if (template === "globe" && !(s.map?.points?.length || s.map?.arrows?.length))
      warns.push(`${at}: "blender" globe has no map points/arrows; it will render a bare spinning globe.`);
  }
  if ((s.person || s.photoFile) && ["ai", "aivideo", "blender"].includes(s.visual))
    errors.push(`${at}: scenes about a real person (person/photoFile) must use a real photo, not "${s.visual}".`);
  if (s.photoFile !== undefined && !/^File:.+\.(jpe?g|png)$/i.test(s.photoFile ?? ""))
    errors.push(`${at}: photoFile must be a Commons file title like "File:Name.jpg".`);
  if (s.media?.stillSrc && !(await exists(path.join(root, "public", s.media.stillSrc)))) warns.push(`${at}: missing still public/${s.media.stillSrc} (thumbnail).`);
  if (!kinds.includes(s.kind)) errors.push(`${at}: kind must be one of ${kinds.join(", ")}.`);
  for (const f of ["label", "headline", "sourceLabel", "narration"]) if (!s[f]) errors.push(`${at}: missing "${f}".`);
  words += (s.narration ?? "").split(/\s+/).filter(Boolean).length;
  if (s.kind === "stat" && !s.value) errors.push(`${at}: stat needs "value".`);
  if (s.kind === "map" && !s.map?.focus?.length) errors.push(`${at}: map needs map.focus (country names).`);
  if (s.kind === "chart" && !(s.chartData?.length >= 2)) errors.push(`${at}: chart needs 2+ chartData entries.`);
  if (["timeline", "compare", "bullets"].includes(s.kind) && !(s.items?.length >= 2)) errors.push(`${at}: needs 2+ items.`);
  if (s.kind === "line" && !(s.chartData?.length >= 2)) errors.push(`${at}: line needs "data" (run fetch-data) or 2+ chartData entries.`);
  if (s.kind === "line" && !s.value) errors.push(`${at}: line needs "value" (run fetch-data).`);
  if (s.data && !(s.chartData?.length >= 2)) errors.push(`${at}: has "data" but no fetched numbers; run "npm run fetch-data -- <episode.json>".`);
  if (s.data && !dataSources.includes(s.data.source)) errors.push(`${at}: data.source must be one of ${dataSources.join(", ")}.`);
  if (s.kind === "ticker") {
    if (!(s.rows?.length >= 2 && s.rows.length <= 6)) errors.push(`${at}: ticker needs 2-6 rows.`);
    for (const row of s.rows ?? []) {
      if (!row.name) errors.push(`${at}: ticker row missing "name".`);
      if (!row.value || !(row.points?.length >= 2) || typeof row.change !== "number")
        errors.push(`${at}: ticker row "${row.name}" has no fetched numbers; run fetch-data.`);
    }
  }
  // Finance data must be fresh: asOf may not be older than the staleness limit.
  const checkFresh = (name, asOf, spec) => {
    if (!asOf) return;
    if (ep.contentType !== "finance" && !spec) return;
    if (spec?.source === "worldbank") return; // annual series
    const limit = spec?.maxStaleDays ?? ep.maxStaleDays ?? 4;
    const age = Math.floor((Date.now() - Date.parse(asOf)) / 86400000);
    if (age > limit) errors.push(`${at}: ${name} data is as of ${asOf} (${age} days old, limit ${limit}). Re-run fetch-data, or raise maxStaleDays.`);
  };
  if (s.data) checkFresh("series", s.asOf, s.data);
  for (const row of s.rows ?? []) checkFresh(`"${row.name}"`, row.asOf, row.data);
  // Unfilled template placeholders must never reach a render.
  const placeholderRe = /YYYY-MM-DD|^Publisher\b|Wikimedia Commons search|^(Date|Year): |^Side [AB]: |^Step (one|two|three): |^(Impact|Outcome) (one|two)$/i;
  const texts = [s.sourceLabel, s.headline, s.unit, s.photoQuery, ...(s.items ?? []).map((it) => (typeof it === "string" ? it : it?.title ?? ""))];
  if (texts.some((t) => typeof t === "string" && placeholderRe.test(t.trim())))
    errors.push(`${at}: still has template placeholder text (e.g. "YYYY-MM-DD", "Publisher", "Side A:"); replace it with researched content.`);
  if ((s.headline ?? "").length > 70) warns.push(`${at}: headline is long (${s.headline.length} chars); keep it under ~70.`);
  if (s.media && !(await exists(path.join(root, "public", s.media.src)))) errors.push(`${at}: missing file public/${s.media.src}.`);
}

// Research hints (research.json next to the episode): people without a photo, India topic without a language decision.
const researchPath = path.join(path.dirname(path.resolve(input)), "research.json");
if (await exists(researchPath)) {
  try {
    const research = JSON.parse(await readFile(researchPath, "utf8"));
    const sceneText = JSON.stringify((ep.scenes ?? []).map((s) => [s.headline, s.body, s.narration]));
    // RULE: every known person / celebrity named in the video must be shown in a real photo (never AI).
    const titleText = JSON.stringify([ep.title, ep.subtitle]);
    for (const p of research.people ?? []) {
      const last = p.name.split(/\s+/).pop();
      const hay = sceneText + titleText;
      const mentioned = hay.includes(p.name) || (last.length > 3 && hay.includes(last)) || (p.nameHi && hay.includes(p.nameHi));
      const pictured = (ep.scenes ?? []).some(
        (s) =>
          s.visual === "photo" &&
          (s.person === p.name || (s.person && s.person.includes(last)) || (s.photoFile && s.photoFile === p.photoFile)),
      );
      if (!mentioned || pictured) continue;
      const msg = `${p.name} is named in the video but no scene shows their photo; add "visual": "photo", "person": "${p.name}"${p.photoFile ? `, "photoFile": "${p.photoFile}"` : ""} to a scene (rule: known people always get a real photo).`;
      if (p.photoFile && !p.photoProblem) errors.push(msg);
      else warns.push(`${msg} No usable Commons portrait was found (${p.photoProblem ?? "none on Wikidata"}); find a freely licensed photo and set photoFile.`);
    }
    if (research.indiaRelated && ep.language === undefined)
      warns.push('India-related topic (research.json) but no "language" set: ask the user Hindi, English or both, then set "language".');
  } catch {
    // ignore a malformed research.json
  }
}

// Length is content-driven. `targetSeconds` (default 60) is a soft guide: going over only warns.
// `maxSeconds` (default 180 = YouTube Shorts limit) is the only hard stop.
const target = ep.targetSeconds ?? 60;
const hardMax = ep.maxSeconds ?? 180;
const estimated = words / 2.6 / (ep.speed ?? languageInfo(ep.language)?.speed ?? 1); // ~155 wpm, divided by narration speed
console.log(`${ep.scenes?.length ?? 0} scenes, ${words} words (~${estimated.toFixed(0)} s spoken).`);
const seconds = ep.durationInFrames ? ep.durationInFrames / 30 : estimated;
if (ep.durationInFrames) console.log(`Rendered length: ${seconds.toFixed(1)} s (soft target ${target} s, hard max ${hardMax} s).`);
if (seconds > hardMax) errors.push(`Video is ~${seconds.toFixed(0)} s, over the ${hardMax} s hard max.`);
else if (seconds > 90) warns.push(`~${seconds.toFixed(0)} s is over Instagram Reels' classic 90 s; fine for Shorts (up to 180 s), but make sure the content needs it.`);
else if (seconds > target) warns.push(`~${seconds.toFixed(0)} s is over the ${target} s target. OK if the content needs it; otherwise tighten.`);

warns.forEach((w) => console.warn(`warning: ${w}`));
if (errors.length) {
  errors.forEach((e) => console.error(`error: ${e}`));
  process.exit(1);
}
console.log("Episode OK.");

