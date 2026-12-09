// Upscales low-resolution scene media with Real-ESRGAN ncnn-vulkan (BSD-3; runs on Intel/AMD/NVIDIA GPUs via Vulkan).
//   - Images whose "cover" fit into 1080x1920 needs > 1.25x enlargement (e.g. 1600x1067 photos, 832x480 frames).
//   - Videos narrower than 1000 px (AI clips are ~480x832): frames are upscaled and re-encoded at 1080x1920.
// The binary (~45 MB) is downloaded once into tools/realesrgan/. If it is missing or Vulkan fails, the step is
// skipped with a warning (the renderer scales the original). Originals are kept (media.originalSrc).
// Usage: node scripts/upscale.mjs <episode.json> [--force] [--video-model realesr-animevideov3|realesrgan-x4plus]
// Env: REALESRGAN_DIR (use an existing install), REALESRGAN_GPU (gpu id, default auto)
import { spawnSync } from "node:child_process";
import { readFile, writeFile, mkdir, rm, readdir, rename } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { episodeNames, exists, probe, publicDir, root, runFfmpeg } from "./lib/media.mjs";

const usage = "Usage: node scripts/upscale.mjs <episode.json> [--force] [--video-model realesr-animevideov3|realesrgan-x4plus]";
const input = process.argv[2];
if (!input || input.startsWith("--")) {
  console.error(usage);
  process.exit(1);
}
const args = process.argv.slice(3);
const force = args.includes("--force");
const vmIdx = args.indexOf("--video-model");
// Default video model is the fast realesr-animevideov3 (x4plus takes ~45 s per 480p frame on an Intel iGPU).
const videoModel = vmIdx >= 0 ? args[vmIdx + 1] : process.env.REALESRGAN_VIDEO_MODEL || "realesr-animevideov3";
const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
episodeNames(episodePath);

const W = 1080;
const H = 1920;
const coverScale = (w, h) => Math.max(W / w, H / h);

/* ------------------------------ find work ------------------------------ */
const todo = [];
for (const [i, scene] of episode.scenes.entries()) {
  const m = scene.media;
  if (!m) continue;
  const file = path.join(publicDir, m.src);
  if (!(await exists(file))) continue;
  if (m.upscaled && !force) continue;
  const src = m.upscaled && m.originalSrc ? m.originalSrc : m.src;
  let info;
  try {
    info = probe(path.join(publicDir, src));
  } catch (e) {
    console.warn(`Scene ${i + 1}: cannot probe ${src} (${e.message})`);
    continue;
  }
  const need = m.type === "image" ? coverScale(info.width, info.height) > 1.25 : info.width < 1000;
  if (need) todo.push({ i, scene, src, info });
}
if (!todo.length) {
  console.log("Upscale: nothing to do (all media is large enough).");
  process.exit(0);
}

/* ------------------------- get Real-ESRGAN binary ------------------------ */
const exeName = process.platform === "win32" ? "realesrgan-ncnn-vulkan.exe" : "realesrgan-ncnn-vulkan";
async function findExe(dir) {
  if (!(await exists(dir))) return null;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name === exeName) return p;
    if (e.isDirectory()) {
      const f = await findExe(p);
      if (f) return f;
    }
  }
  return null;
}
async function getRealEsrgan() {
  const toolDir = process.env.REALESRGAN_DIR || path.join(root, "tools", "realesrgan");
  let exe = await findExe(toolDir);
  if (exe) return exe;
  const plat = { win32: "windows", linux: "ubuntu", darwin: "macos" }[process.platform];
  if (!plat) throw new Error(`no Real-ESRGAN build for ${process.platform}`);
  const url = `https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-${plat}.zip`;
  console.log(`Downloading Real-ESRGAN ncnn-vulkan (~45 MB, once) from ${url}`);
  await mkdir(toolDir, { recursive: true });
  const res = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  const zip = path.join(toolDir, "realesrgan.zip");
  await writeFile(zip, Buffer.from(await res.arrayBuffer()));
  const tries = [
    ["tar", ["-xf", zip, "-C", toolDir]],
    ["unzip", ["-o", zip, "-d", toolDir]],
    ["powershell", ["-NoProfile", "-Command", `Expand-Archive -Force -LiteralPath '${zip}' -DestinationPath '${toolDir}'`]],
  ];
  for (const [cmd, a] of tries) if (spawnSync(cmd, a, { stdio: "ignore" }).status === 0) break;
  await rm(zip, { force: true });
  exe = await findExe(toolDir);
  if (!exe) throw new Error("could not unpack the Real-ESRGAN archive");
  if (process.platform !== "win32") spawnSync("chmod", ["+x", exe]);
  return exe;
}

function esrgan(exe, inPath, outPath, model, scale) {
  const a = ["-i", inPath, "-o", outPath, "-n", model, "-s", String(scale), "-f", "png"];
  if (process.env.REALESRGAN_GPU) a.push("-g", process.env.REALESRGAN_GPU);
  const r = spawnSync(exe, a, { cwd: path.dirname(exe), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    const msg = (r.stderr || r.error?.message || "").split(/\r?\n/).filter((l) => l.trim() && !/^\d+(\.\d+)?%$/.test(l.trim()));
    throw new Error(`Real-ESRGAN failed (exit ${r.status}): ${msg.slice(-5).join(" | ") || "no details"}`);
  }
}

let exe;
try {
  exe = await getRealEsrgan();
} catch (e) {
  console.warn(`Upscale skipped: Real-ESRGAN unavailable (${e.message}). The renderer will scale the originals.`);
  process.exit(0);
}

/* -------------------------------- upscale -------------------------------- */
const tmpRoot = path.join(os.tmpdir(), `aivideos-upscale-${process.pid}`);
for (const { i, scene, src, info } of todo) {
  const num = String(i + 1).padStart(2, "0");
  const m = scene.media;
  const t0 = Date.now();
  const tmp = path.join(tmpRoot, num);
  await mkdir(tmp, { recursive: true });
  try {
    if (m.type === "image") {
      // x4 model (its only native scale); then scale so the image covers 1242x2208 (room for the 1.15x parallax/Ken Burns zoom).
      const rel = src.replace(/(\.up)?\.[a-z0-9]+$/i, ".up.jpg");
      esrgan(exe, path.join(publicDir, src), path.join(tmp, "up.png"), "realesrgan-x4plus", 4);
      runFfmpeg([
        "-i", path.join(tmp, "up.png"),
        "-vf", `scale=${Math.round(W * 1.15)}:${Math.round(H * 1.15)}:force_original_aspect_ratio=increase:flags=lanczos`,
        "-q:v", "2", path.join(publicDir, rel),
      ]);
      const out = probe(path.join(publicDir, rel));
      scene.media = { ...m, src: rel, originalSrc: src, upscaled: true };
      delete scene.media.depthSrc; // depth map must match the new file; generate-depth recreates it
      console.log(`Scene ${num}: image ${info.width}x${info.height} -> ${out.width}x${out.height} (${Math.round((Date.now() - t0) / 1000)} s)`);
    } else {
      // Video: frames -> Real-ESRGAN -> 1080x1920 H.264 at the source frame rate.
      const fps = info.fps || 16;
      const inDir = path.join(tmp, "in");
      const outDir = path.join(tmp, "out");
      await mkdir(inDir, { recursive: true });
      await mkdir(outDir, { recursive: true });
      runFfmpeg(["-i", path.join(publicDir, src), path.join(inDir, "f%05d.png")]);
      const scale = videoModel === "realesrgan-x4plus" ? 4 : coverScale(info.width, info.height) > 2.2 ? 3 : 2;
      console.log(`Scene ${num}: upscaling ${(await readdir(inDir)).length} frames with ${videoModel} x${scale} (slow on integrated GPUs)...`);
      esrgan(exe, inDir, outDir, videoModel, scale);
      const rel = src.replace(/(\.up)?\.[a-z0-9]+$/i, ".up.mp4");
      const tmpOut = path.join(tmp, "out.mp4");
      runFfmpeg([
        "-framerate", String(fps), "-i", path.join(outDir, "f%05d.png"),
        "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}`,
        "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", tmpOut,
      ]);
      await rename(tmpOut, path.join(publicDir, rel)).catch(async () => {
        await writeFile(path.join(publicDir, rel), await readFile(tmpOut));
      });
      const out = probe(path.join(publicDir, rel));
      scene.media = { ...m, src: rel, originalSrc: src, upscaled: true, width: out.width, height: out.height, seconds: Number(out.seconds.toFixed(2)) };
      console.log(`Scene ${num}: video ${info.width}x${info.height} -> ${out.width}x${out.height} (${Math.round((Date.now() - t0) / 1000)} s)`);
    }
  } catch (e) {
    console.warn(`Scene ${num}: upscale failed (${e.message}); keeping the original.`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
await rm(tmpRoot, { recursive: true, force: true });
await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");




