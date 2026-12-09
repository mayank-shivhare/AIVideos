// Batch Wan generation on a free Kaggle GPU (alternative to the HF Spaces when their ZeroGPU quota is used up).
//   export: node scripts/kaggle-wan.mjs export <episode.json>        -> episodes/<date>/<name>/<name>.wan-jobs/ (jobs.json + stills)
//   import: node scripts/kaggle-wan.mjs import <episode.json> <dir>  -> reads scene-NN.mp4 clips made by tools/kaggle-wan.ipynb
// See tools/kaggle-wan.ipynb (first cell) for the Kaggle steps. Clips are marked aiGenerated and shown as "AI VIDEO".
import { readFile, writeFile, mkdir, copyFile, readdir } from "node:fs/promises";
import path from "node:path";
import { episodeNames, exists, outFile, probe, publicDir, root, writeCredits } from "./lib/media.mjs";

const [mode, input, dirArg] = process.argv.slice(2);
if (!["export", "import"].includes(mode) || !input || (mode === "import" && !dirArg)) {
  console.error("Usage: node scripts/kaggle-wan.mjs export <episode.json>\n       node scripts/kaggle-wan.mjs import <episode.json> <clips-dir>");
  process.exit(1);
}
const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
const { slug } = episodeNames(episodePath);
const heroes = episode.scenes.map((scene, i) => ({ scene, i })).filter(({ scene }) => scene.visual === "aivideo");
const num = (i) => String(i + 1).padStart(2, "0");

if (mode === "export") {
  if (!heroes.length) {
    console.log('No scenes with visual "aivideo".');
    process.exit(0);
  }
  const out = outFile(episodePath, ".wan-jobs");
  await mkdir(out, { recursive: true });
  const jobs = [];
  for (const { scene, i } of heroes) {
    const m = scene.media;
    const stillRel = m?.type === "image" ? m.originalSrc ?? m.src : m?.stillSrc;
    if (!stillRel || !(await exists(path.join(publicDir, stillRel)))) {
      console.warn(`Scene ${num(i)}: no still (run generate-visuals first); skipped.`);
      continue;
    }
    const stillIsAi = m.type === "image" ? !!m.aiGenerated : !!m.stillAiGenerated;
    if (!stillIsAi && !scene.animatePhoto) {
      console.warn(`Scene ${num(i)}: real photo; set "animatePhoto": true to animate it. Skipped.`);
      continue;
    }
    const file = `scene-${num(i)}${path.extname(stillRel)}`;
    await copyFile(path.join(publicDir, stillRel), path.join(out, file));
    jobs.push({
      scene: i + 1,
      image: file,
      prompt: `${scene.motionPrompt || scene.imagePrompt || scene.headline}. Smooth slow cinematic camera push-in, natural subtle motion, stable, realistic physics, no text.`,
    });
  }
  await writeFile(path.join(out, "jobs.json"), `${JSON.stringify(jobs, null, 2)}\n`, "utf8");
  console.log(`Exported ${jobs.length} job(s) to ${path.relative(root, out)}.\nUpload that folder as a Kaggle dataset, run tools/kaggle-wan.ipynb, download wan-clips.zip, unzip, then:\n  node scripts/kaggle-wan.mjs import ${input} <unzipped-dir>`);
} else {
  const dir = path.resolve(dirArg);
  const files = new Set(await readdir(dir));
  let n = 0;
  for (const { scene, i } of heroes) {
    const name = `scene-${num(i)}.mp4`;
    if (!files.has(name)) continue;
    const m = scene.media;
    const stillRel = m?.type === "image" ? m.originalSrc ?? m.src : m?.stillSrc;
    const rel = `episodes/${slug}/assets/scene-${num(i)}.ai.mp4`;
    const dest = path.join(publicDir, rel);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(path.join(dir, name), dest);
    const info = probe(dest);
    const stillAi = m?.type === "image" ? !!m.aiGenerated : !!m?.stillAiGenerated;
    const stillCredit = m?.type === "image" ? m.credit : m?.stillCredit;
    scene.media = {
      type: "video",
      src: rel,
      aiGenerated: true,
      seconds: Number(info.seconds.toFixed(2)),
      width: info.width,
      height: info.height,
      ...(stillRel ? { stillSrc: stillRel } : {}),
      stillAiGenerated: stillAi,
      ...(stillCredit ? { stillCredit } : {}),
      credit: "AI video: Wan 2.2 TI2V-5B image-to-video (Apache 2.0), generated on a free Kaggle GPU from the scene still.",
    };
    console.log(`Scene ${num(i)}: imported ${info.width}x${info.height}, ${info.seconds.toFixed(1)} s`);
    n++;
  }
  await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");
  await writeCredits(episodePath, episode);
  console.log(n ? `Imported ${n} clip(s). Run "npm run upscale -- ${input}" next (optional), then make.` : `No scene-NN.mp4 clips matched in ${dir}.`);
}

