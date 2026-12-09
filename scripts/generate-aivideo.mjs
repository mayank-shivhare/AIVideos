// Animates the still of "hero" scenes (scene.visual === "aivideo") into a short clip with Wan 2.2 image-to-video
// on free Hugging Face ZeroGPU Spaces (Wan 2.2 and its Lightning LoRA are Apache 2.0).
//   - Only AI stills are animated by default (real photos would become fake footage); set scene.animatePhoto to override.
//   - At most 2 hero clips per episode (ZeroGPU quota). An HF_TOKEN (free account) gives a much larger daily quota.
//   - Any failure (quota, queue, Space down, timeout) keeps the still, which then gets the 2.5D parallax move.
// Usage: node scripts/generate-aivideo.mjs <episode.json> [--force]
// Env: HF_TOKEN, HF_WAN_SPACES (comma list, default below), WAN_SECONDS (default 5), WAN_TIMEOUT_SEC (default 600)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { episodeNames, exists, probe, publicDir, writeCredits } from "./lib/media.mjs";

const usage = "Usage: node scripts/generate-aivideo.mjs <episode.json> [--force]";
const input = process.argv[2];
if (!input || input.startsWith("--")) {
  console.error(usage);
  process.exit(1);
}
const force = process.argv.includes("--force");
const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
const { slug } = episodeNames(episodePath);

const MAX_CLIPS = 2;
const { HF_TOKEN } = process.env;
const SPACES = (process.env.HF_WAN_SPACES || "zerogpu-aoti/wan2-2-fp8da-aoti-faster,r3gm/wan2-2-fp8da-aoti-preview")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const SECONDS = Number(process.env.WAN_SECONDS || 5);
const TIMEOUT = Number(process.env.WAN_TIMEOUT_SEC || 600) * 1000;
const NEGATIVE =
  "text, subtitles, watermark, logo, signature, static, still picture, blurry, low quality, jpeg artifacts, deformed, distorted, " +
  "extra limbs, morphing, flicker, overexposed, ugly";

const heroes = episode.scenes
  .map((scene, i) => ({ scene, i }))
  .filter(({ scene }) => scene.visual === "aivideo");
if (!heroes.length) {
  console.log("AI video: no scenes with visual \"aivideo\".");
  process.exit(0);
}
if (heroes.length > MAX_CLIPS) console.warn(`AI video: ${heroes.length} hero scenes; only the first ${MAX_CLIPS} are animated.`);

/** Finds the first downloadable URL in a Gradio result (shapes differ between Spaces). */
const findUrl = (v) => {
  if (!v) return null;
  if (typeof v === "string") return /^https?:/.test(v) ? v : null;
  if (Array.isArray(v)) return v.map(findUrl).find(Boolean) ?? null;
  if (typeof v === "object") return findUrl(v.url) ?? findUrl(v.video) ?? Object.values(v).map(findUrl).find(Boolean) ?? null;
  return null;
};

const withTimeout = (promise, ms, what) =>
  Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms / 1000} s`)), ms))]);

let gradio;
let quotaHit = false;

async function wan(space, stillFile, prompt, outFile) {
  gradio ??= await import("@gradio/client");
  const { Client, handle_file } = gradio;
  const client = await withTimeout(Client.connect(space, HF_TOKEN ? { token: HF_TOKEN } : {}), 60000, "connect");
  try {
    return await generate(client, handle_file, stillFile, prompt, outFile);
  } finally {
    try {
      client.close?.();
    } catch {
      // ignore
    }
  }
}

async function generate(client, handle_file, stillFile, prompt, outFile) {
  const ext = path.extname(stillFile).toLowerCase();
  const image = new Blob([await readFile(stillFile)], { type: ext === ".png" ? "image/png" : "image/jpeg" });
  const params = {
    input_image: handle_file(image),
    prompt,
    negative_prompt: NEGATIVE,
    duration_seconds: SECONDS,
    steps: 6,
    seed: 42,
    randomize_seed: true,
  };
  let result;
  try {
    result = await withTimeout(client.predict("/generate_video", params), TIMEOUT, "generation");
  } catch (e) {
    const msg = e?.message ?? String(e?.title ?? e);
    // Some Spaces cap the duration lower; retry once with a shorter clip.
    if (/duration|less than or equal|maximum/i.test(msg) && SECONDS > 3.5) {
      result = await withTimeout(client.predict("/generate_video", { ...params, duration_seconds: 3.5 }), TIMEOUT, "generation");
    } else throw new Error(msg);
  }
  const url = findUrl(result?.data);
  if (!url) throw new Error("Space returned no video");
  const res = await fetch(url, { headers: HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {}, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 20000) throw new Error("video too small");
  await writeFile(outFile, buf);
}

for (const { scene, i } of heroes.slice(0, MAX_CLIPS)) {
  const num = String(i + 1).padStart(2, "0");
  const rel = `episodes/${slug}/assets/scene-${num}.ai.mp4`;
  const out = path.join(publicDir, rel);
  await mkdir(path.dirname(out), { recursive: true });
  const m = scene.media;
  if (!force && m?.type === "video" && m.aiGenerated && m.stillSrc && (await exists(path.join(publicDir, m.src)))) {
    console.log(`Scene ${num}: keeping AI clip ${m.src}`);
    continue;
  }
  // The still: current image, or the one we animated earlier (when --force).
  const stillRel = m?.type === "image" ? m.originalSrc ?? m.src : m?.stillSrc;
  if (!stillRel || !(await exists(path.join(publicDir, stillRel)))) {
    console.warn(`Scene ${num}: no still image to animate (run generate-visuals first); skipped.`);
    continue;
  }
  const stillIsAi = m?.type === "image" ? !!m.aiGenerated : !!m?.stillAiGenerated;
  if (!stillIsAi && !scene.animatePhoto) {
    console.warn(`Scene ${num}: the still is a real photo; not animating it (set "animatePhoto": true to allow). Parallax is used.`);
    continue;
  }
  if (quotaHit) {
    console.warn(`Scene ${num}: skipped (GPU quota reached); parallax is used.`);
    continue;
  }
  const prompt = `${scene.motionPrompt || scene.imagePrompt || scene.headline}. Smooth slow cinematic camera push-in, natural subtle motion, stable, realistic physics, no text.`;
  let done = false;
  for (const space of SPACES) {
    const t0 = Date.now();
    console.log(`Scene ${num}: animating with ${space} (can take a few minutes in the queue)...`);
    try {
      await wan(space, path.join(publicDir, stillRel), prompt, out);
      const info = probe(out);
      const stillCredit = m?.type === "image" ? m.credit : m?.stillCredit;
      scene.media = {
        type: "video",
        src: rel,
        aiGenerated: true,
        seconds: Number(info.seconds.toFixed(2)),
        width: info.width,
        height: info.height,
        stillSrc: stillRel,
        stillAiGenerated: stillIsAi,
        ...(stillCredit ? { stillCredit } : {}),
        credit: `AI video: Wan 2.2 image-to-video (Apache 2.0) via Hugging Face Space ${space}, animated from the scene still. Prompt: ${prompt}`,
      };
      console.log(`Scene ${num}: AI clip ${info.width}x${info.height}, ${info.seconds.toFixed(1)} s (${Math.round((Date.now() - t0) / 1000)} s)`);
      done = true;
      break;
    } catch (e) {
      const msg = e?.message ?? String(e);
      console.warn(`Scene ${num}: ${space} failed (${msg.slice(0, 300)})`);
      if (/quota|exceeded your gpu|zerogpu/i.test(msg)) {
        quotaHit = true;
        console.warn(HF_TOKEN ? "GPU quota reached for today; try again later." : "GPU quota reached. Set HF_TOKEN (free Hugging Face account) for a larger daily quota.");
        break;
      }
    }
  }
  if (!done) console.log(`Scene ${num}: ${m?.type === "video" ? "keeping the previous clip" : "keeping the still (parallax)"}.`);
}

await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");
await writeCredits(episodePath, episode);
// No process.exit(): on Windows/Node 24 exiting while Gradio handles close can trip a libuv assertion.
// If a stray handle keeps the process alive, leave anyway after a grace period.
setTimeout(() => process.exit(0), 15000).unref();



