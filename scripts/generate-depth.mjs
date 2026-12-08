// Creates a soft "foreground mask" for each still image (Depth Anything V2 Small, Apache 2.0, runs on CPU).
// The renderer uses it for a 2.5D parallax camera move: near objects move more than the background.
// Usage: node scripts/generate-depth.mjs <episode.json> [--force]
import { readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2];
if (!input || input.startsWith("--")) {
  console.error("Usage: node scripts/generate-depth.mjs <episode.json> [--force]");
  process.exit(1);
}
const force = process.argv.includes("--force");
const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
const exists = (p) => access(p).then(() => true, () => false);

const todo = [];
for (const scene of episode.scenes) {
  const m = scene.media;
  if (!m || m.type !== "image" || scene.motion === "static") continue;
  const depthRel = m.src.replace(/\.[a-z0-9]+$/i, ".depth.png");
  if (!force && m.depthSrc === depthRel && (await exists(path.join(root, "public", depthRel)))) continue;
  todo.push({ scene, depthRel });
}
if (!todo.length) {
  console.log("Depth maps: nothing to do.");
  process.exit(0);
}

const { pipeline, RawImage } = await import("@huggingface/transformers");
console.log("Loading depth model (first run downloads ~50 MB)...");
const estimator = await pipeline("depth-estimation", "onnx-community/depth-anything-v2-small", { device: "cpu" });

function boxBlur(data, w, h, r) {
  const tmp = new Float32Array(w * h);
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += data[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = sum / (2 * r + 1);
      sum += data[y * w + Math.min(w - 1, x + r + 1)] - data[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / (2 * r + 1);
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

for (const { scene, depthRel } of todo) {
  try {
    const image = await RawImage.read(path.join(root, "public", scene.media.src));
    const { depth } = await estimator(image);
    const { width: w, height: h, data } = depth;
    let lo = 255;
    let hi = 0;
    for (const v of data) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const mask = new Uint8ClampedArray(w * h);
    for (let i = 0; i < mask.length; i++) {
      const t = Math.min(1, Math.max(0, (data[i] - lo) / Math.max(1, hi - lo))); // 1 = near
      const s = Math.min(1, Math.max(0, (t - 0.45) / 0.3)); // keep the nearest ~half
      mask[i] = Math.round(s * s * (3 - 2 * s) * 255);
    }
    const soft = boxBlur(mask, w, h, Math.max(2, Math.round(w / 200)));
    const out = new RawImage(soft, w, h, 1);
    await out.save(path.join(root, "public", depthRel));
    scene.media.depthSrc = depthRel;
    console.log(`Depth map saved: ${depthRel}`);
  } catch (e) {
    console.warn(`Depth map failed for ${scene.media.src} (${e.message}); Ken Burns zoom will be used.`);
  }
}
await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");

