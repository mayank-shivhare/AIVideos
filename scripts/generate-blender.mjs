// Renders "hero" scenes (scene.visual === "blender") as short 3D clips with a local Blender install.
//   - Procedural templates in tools/blender/ (chart3d, line3d, globe), rendered headless with Eevee
//     to a PNG sequence at 1080x1920, encoded with the bundled ffmpeg. No network, no quota.
//   - Any failure (Blender missing, render error, timeout) keeps the fallback still from
//     generate-visuals, which then gets the 2.5D parallax move - same contract as generate-aivideo.
//   - Blender clips are deterministic animation, not AI footage: they are labelled "3D ANIMATION"
//     on screen (media.generated3d), never used for scenes about a real person (validator enforces).
// Usage: node scripts/generate-blender.mjs <episode.json> [--force] [--keep-frames]
// Env: BLENDER_BIN, BLENDER_SECONDS (default 4, per-scene blender.seconds wins),
//      BLENDER_TIMEOUT_SEC (default 900 per clip), BLENDER_SCALE (resolution %, default 50 = 540x960;
//      the upscale step then brings clips to 1080x1920. Measured on Apple M1/Eevee: 50% ~1.6 s/frame,
//      100% ~3.7 s/frame - set 100 on a discrete GPU),
//      BLENDER_ENGINE (eevee default; "cycles" = CPU Cycles fallback for machines where headless Eevee has no GPU)
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { episodeNames, exists, findBlender, probe, publicDir, root, runFfmpeg, writeCredits } from "./lib/media.mjs";

const input = process.argv[2];
if (!input || input.startsWith("--")) {
  console.error("Usage: node scripts/generate-blender.mjs <episode.json> [--force] [--keep-frames]");
  process.exit(1);
}
const force = process.argv.includes("--force");
const keepFrames = process.argv.includes("--keep-frames");
const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
const { slug } = episodeNames(episodePath);

const MAX_CLIPS = 2; // hero shots only; each clip costs minutes of local render time
const TIMEOUT = Number(process.env.BLENDER_TIMEOUT_SEC || 900) * 1000;
const SCALE = String(process.env.BLENDER_SCALE || 50);
const BG = "#070A14"; // matches the Remotion backdrop so clips blend into the grade

const heroes = episode.scenes
  .map((scene, i) => ({ scene, i }))
  .filter(({ scene }) => scene.visual === "blender");

if (!heroes.length) {
  console.log('Blender: no scenes with visual "blender".');
  process.exit(0);
}
if (heroes.length > MAX_CLIPS) console.warn(`Blender: ${heroes.length} hero scenes; only the first ${MAX_CLIPS} are rendered.`);

const blender = findBlender();
if (!blender) {
  console.warn(
    'Blender: no Blender install found ($BLENDER_BIN, PATH, or /Applications/Blender.app). ' +
      "Install it (macOS: brew install --cask blender) or rerun with --no-blender. Keeping the fallback stills.",
  );
  process.exit(0);
}
console.log(`Blender: ${blender.version} (${blender.bin})`);

const templateOf = (scene) =>
  scene.blender?.template || (scene.kind === "map" ? "globe" : scene.kind === "line" ? "line3d" : "chart3d");

const specOf = (scene, template, seconds) => {
  const base = {
    template,
    seconds,
    width: 1080,
    height: 1920,
    bg: BG,
    accent: episode.accent || "#38BDF8",
    engine: (process.env.BLENDER_ENGINE || "eevee").toLowerCase(),
  };
  if (template === "globe") return { ...base, points: scene.map?.points ?? [], arrows: scene.map?.arrows ?? [] };
  return { ...base, values: scene.chartData ?? [] };
};

const hasData = (scene, template) =>
  template === "globe" ? true : (scene.chartData?.length ?? 0) >= 2;

for (const { scene, i } of heroes.slice(0, MAX_CLIPS)) {
  const num = String(i + 1).padStart(2, 0);
  const template = templateOf(scene);
  const rel = `episodes/${slug}/assets/scene-${num}.blender.mp4`;
  const outFile = path.join(publicDir, rel);
  const framesDir = path.join(publicDir, `episodes/${slug}/assets/scene-${num}.blender-frames`);
  const m = scene.media;

  if (!force && m?.type === "video" && m.generated3d && (await exists(outFile))) {
    console.log(`Scene ${num}: keeping Blender clip ${m.src}`);
    continue;
  }
  if (!hasData(scene, template)) {
    console.warn(`Scene ${num}: "${visualLabel(template)}" template needs 2+ chartData entries; keeping the fallback still.`);
    continue;
  }

  const seconds = scene.blender?.seconds || Number(process.env.BLENDER_SECONDS || 4);
  const specPath = path.join(path.dirname(outFile), `scene-${num}.blender.json`);
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(specPath, `${JSON.stringify(specOf(scene, template, seconds), null, 2)}\n`, "utf8");
  await rm(framesDir, { recursive: true, force: true });

  const script = path.join(root, "tools/blender", `${template}.py`);
  const t0 = Date.now();
  console.log(`Scene ${num}: rendering ${seconds}s ${template} clip with ${process.env.BLENDER_ENGINE || "eevee"} (can take a few minutes)...`);
  const r = spawnSync(
    blender.bin,
    ["--background", "--factory-startup", "--python", script, "--", "--spec", specPath, "--out-dir", framesDir, "--scale", SCALE],
    { encoding: "utf8", timeout: TIMEOUT, maxBuffer: 64 * 1024 * 1024 },
  );
  const frame1 = path.join(framesDir, "frame_0001.png");
  if (r.status !== 0 || !(await exists(frame1))) {
    const tail = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim().split("\n").slice(-5).join(" | ");
    console.warn(`Scene ${num}: Blender failed (exit ${r.status}${r.error ? `, ${r.error.message}` : ""}); keeping the fallback still. ${tail.slice(0, 400)}`);
    continue;
  }

  try {
    runFfmpeg(["-framerate", "30", "-i", path.join(framesDir, "frame_%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart", outFile]);
  } catch (e) {
    console.warn(`Scene ${num}: encoding the Blender clip failed (${e.message}); keeping the fallback still.`);
    continue;
  }

  const info = probe(outFile);
  // A representative frame as the cover still (last third of the clip, animation settled).
  const stillRel = `episodes/${slug}/assets/scene-${num}.blender.jpg`;
  const stillAbs = path.join(publicDir, stillRel);
  try {
    runFfmpeg(["-ss", String(Math.max(0.5, info.seconds * 0.75)), "-i", outFile, "-frames:v", "1", "-q:v", "3", stillAbs]);
  } catch {
    // still is a nicety; the clip's first frame still works as a cover
  }
  const credit = `3D animation: Blender (${process.env.BLENDER_ENGINE || "eevee"}, GPL) template "${template}" rendered locally by scripts/generate-blender.mjs. Spec: ${path.basename(specPath)}.`;
  const hasStill = await exists(stillAbs);
  const prevStill = m?.type === "image" ? { stillSrc: m.src, stillCredit: m.credit } : m?.stillSrc ? { stillSrc: m.stillSrc, stillCredit: m.stillCredit } : {};
  scene.media = {
    type: "video",
    src: rel,
    seconds: Number(info.seconds.toFixed(2)),
    width: info.width,
    height: info.height,
    generated3d: true,
    credit,
    ...(hasStill ? { stillSrc: stillRel, stillCredit: credit } : prevStill),
  };
  console.log(`Scene ${num}: Blender clip ${info.width}x${info.height}, ${info.seconds.toFixed(1)} s (${Math.round((Date.now() - t0) / 1000)} s)`);
  if (!keepFrames) await rm(framesDir, { recursive: true, force: true });
}

function visualLabel(template) {
  return template === "globe" ? "globe" : template;
}

await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");
await writeCredits(episodePath, episode);
