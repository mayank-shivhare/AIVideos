// Automated QA of a rendered episode. Writes dist/<name>.qa.md and dist/<name>.qa-sheet.png (contact sheet). Exit code 1 on failures.
// Usage: node scripts/qa-episode.mjs <slug | episodes/x.json>
// Checks: validator, ffprobe (size/fps/codec/audio/duration), loudness (-14 LUFS, <= -1 dBTP), black/frozen frames,
//         text length (overflow heuristic), caption safe zone (read from src/video.tsx), credits, contact sheet.
import { spawnSync } from "node:child_process";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { episodeNames, exists, ffmpegPath, ffprobePath, root } from "./lib/media.mjs";

const arg = process.argv[2];
if (!arg || arg.startsWith("--")) {
  console.error("Usage: node scripts/qa-episode.mjs <slug | episodes/x.json>");
  process.exit(1);
}
const episodeRel = arg.endsWith(".json")
  ? arg
  : (await exists(path.join(root, `episodes/${arg}/episode.json`)))
    ? `episodes/${arg}/episode.json`
    : `episodes/${arg}.json`;
const episodePath = path.resolve(root, episodeRel);
if (!(await exists(episodePath))) {
  console.error(`Episode not found: ${episodeRel}`);
  process.exit(1);
}
const episode = JSON.parse(await readFile(episodePath, "utf8"));
const { name, slug } = episodeNames(episodePath);
const outName = arg.endsWith(".json") ? name : arg;
const video = path.join(root, "dist", `${outName}.mp4`);

const results = []; // { level: "pass" | "warn" | "fail", text }
const pass = (text) => results.push({ level: "pass", text });
const warn = (text) => results.push({ level: "warn", text });
const fail = (text) => results.push({ level: "fail", text });
const spawn = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });

// 1. Script validator -------------------------------------------------------
{
  const r = spawn("node", [path.join(root, "scripts/validate-episode.mjs"), episodePath]);
  const lines = `${r.stderr}\n${r.stdout}`.split(/\r?\n/);
  const errs = lines.filter((l) => l.startsWith("error:"));
  const ws = lines.filter((l) => l.startsWith("warning:"));
  if (r.status !== 0) errs.forEach((e) => fail(`Validator: ${e.slice(6).trim()}`));
  else pass("Validator: episode OK");
  ws.forEach((w) => warn(`Validator: ${w.slice(8).trim()}`));
}

// 2. Text length / overflow heuristics -------------------------------------
{
  let issues = 0;
  const limit = (at, field, text, max, level = "fail") => {
    if (typeof text === "string" && text.length > max) {
      issues++;
      (level === "fail" ? fail : warn)(`${at}: ${field} is ${text.length} chars (max ${max}); text may overflow or be cut off.`);
    }
  };
  for (const [i, s] of (episode.scenes ?? []).entries()) {
    const at = `Scene ${i + 1}`;
    limit(at, "headline", s.headline, 90);
    limit(at, "headline", s.headline, 70, "warn");
    limit(at, "label", s.label, 28);
    limit(at, "body", s.body, 220);
    limit(at, "unit", s.unit, 70);
    limit(at, "sourceLabel", s.sourceLabel, 60);
    if (s.value && String(s.value).length > 9) {
      issues++;
      warn(`${at}: value "${s.value}" is long; it is shrunk to fit.`);
    }
    for (const it of s.items ?? []) limit(at, "item", typeof it === "string" ? it : (it.title ?? it.text ?? it.label ?? ""), 80, "warn");
    const words = (s.narration ?? "").split(/\s+/).filter(Boolean).length;
    if (words > 90) {
      issues++;
      warn(`${at}: narration has ${words} words (~${Math.round(words / 2.6)} s); consider splitting the scene.`);
    }
  }
  if (!issues) pass("Text lengths within limits");
}

// 3. Caption safe zone (static check of the renderer) ----------------------
{
  const src = await readFile(path.join(root, "src/video.tsx"), "utf8");
  const m = src.match(/Captions sit[^\n]*\n\s*<div style=\{\{ position: "absolute", left: (\d+), width: (\d+), top: (\d+)/);
  if (!m) warn("Caption safe zone: could not read the caption box from src/video.tsx.");
  else {
    const [left, width, top] = m.slice(1).map(Number);
    const right = left + width;
    const maxRight = Math.floor(1080 * 0.88);
    const maxBottom = Math.floor(1920 * 0.8);
    const approxBottom = top + 3 * 76; // up to three caption lines
    if (right > maxRight) fail(`Caption box right edge ${right}px is inside the right 12% (limit ${maxRight}px).`);
    else if (approxBottom > maxBottom) fail(`Caption box may reach ${approxBottom}px, inside the bottom 20% (limit ${maxBottom}px).`);
    else pass(`Captions in safe zone (x ${left}-${right}px, top ${top}px)`);
  }
}

// 4. Credits ------------------------------------------------------------------
{
  let missing = 0;
  for (const [i, s] of (episode.scenes ?? []).entries()) {
    if (s.media && !(s.media.credit ?? "").trim()) {
      missing++;
      fail(`Scene ${i + 1}: media has no credit line.`);
    }
    if (s.media?.aiGenerated && !/AI/i.test(s.media.credit ?? "")) {
      missing++;
      warn(`Scene ${i + 1}: AI media credit does not say it is AI-generated.`);
    }
  }
  const hasMedia = (episode.scenes ?? []).some((s) => s.media);
  const creditsFile = path.join(path.dirname(episodePath), name === "episode" ? "credits.md" : `${name}.credits.md`);
  if (hasMedia && !(await exists(creditsFile))) {
    missing++;
    fail(`Credits file missing (${path.relative(root, creditsFile)}); run generate-visuals.`);
  }
  if (episode.mixSrc && episode.music !== false && episode.music?.src && !episode.musicCredit)
    warn("Custom music track has no musicCredit.");
  if (!missing) pass("Credits present for all media");
}

// 5. Video checks ------------------------------------------------------------
if (!(await exists(video))) {
  fail(`Rendered video not found: dist/${outName}.mp4 (run "npm run make -- ${outName}" first).`);
} else {
  const pr = spawn(ffprobePath, ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt:format=duration", "-of", "json", video]);
  let duration = 0;
  try {
    const j = JSON.parse(pr.stdout);
    duration = Number(j.format?.duration) || 0;
    const v = j.streams?.find((s) => s.codec_type === "video");
    const a = j.streams?.find((s) => s.codec_type === "audio");
    if (!v) fail("No video stream.");
    else {
      if (v.width !== 1080 || v.height !== 1920) fail(`Size is ${v.width}x${v.height}, expected 1080x1920.`);
      else pass("Size 1080x1920");
      const [n, d] = String(v.r_frame_rate).split("/").map(Number);
      const fps = d ? n / d : 0;
      if (Math.abs(fps - 30) > 0.01) fail(`Frame rate is ${fps.toFixed(2)}, expected 30.`);
      else pass("30 fps");
      if (v.codec_name !== "h264") fail(`Video codec is ${v.codec_name}, expected h264.`);
      else pass(`Codec h264 (${v.pix_fmt})`);
      if (v.pix_fmt && !["yuv420p", "yuvj420p"].includes(v.pix_fmt)) warn(`Pixel format ${v.pix_fmt}; yuv420p is the most compatible.`);
    }
    if (!a) fail("No audio stream.");
    else pass(`Audio present (${a.codec_name})`);
  } catch (e) {
    fail(`ffprobe failed: ${e.message}`);
  }

  const hard = episode.maxSeconds ?? 180;
  const target = episode.targetSeconds ?? 60;
  if (duration) {
    if (duration > hard) fail(`Duration ${duration.toFixed(1)} s is over the hard max ${hard} s.`);
    else if (duration > 90) warn(`Duration ${duration.toFixed(1)} s is over 90 s (Reels classic limit).`);
    else if (duration > target) warn(`Duration ${duration.toFixed(1)} s is over the ${target} s target.`);
    else pass(`Duration ${duration.toFixed(1)} s (target ${target} s)`);
    if (episode.durationInFrames && Math.abs(duration - episode.durationInFrames / 30) > 0.6)
      warn(`Video is ${duration.toFixed(1)} s but the episode says ${(episode.durationInFrames / 30).toFixed(1)} s (stale render?).`);
  }

  // Loudness
  {
    const r = spawn(ffmpegPath, ["-hide_banner", "-nostats", "-i", video, "-af", "loudnorm=I=-14:TP=-1:LRA=11:print_format=json", "-f", "null", "-"]);
    const m = r.stderr.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/);
    if (!m) warn("Loudness: could not measure.");
    else {
      const j = JSON.parse(m[0]);
      const lufs = Number(j.input_i);
      const tp = Number(j.input_tp);
      if (!Number.isFinite(lufs)) warn("Loudness: no audio level (silent?).");
      else {
        const diff = Math.abs(lufs + 14);
        if (diff > 2) fail(`Loudness ${lufs.toFixed(1)} LUFS (target -14, tolerance 2).`);
        else if (diff > 1) warn(`Loudness ${lufs.toFixed(1)} LUFS (target -14).`);
        else pass(`Loudness ${lufs.toFixed(1)} LUFS`);
        if (tp > -1) fail(`True peak ${tp.toFixed(1)} dBTP is above -1 dBTP.`);
        else pass(`True peak ${tp.toFixed(1)} dBTP`);
      }
    }
  }

  // Black and frozen frames
  {
    const r = spawn(ffmpegPath, ["-hide_banner", "-nostats", "-i", video, "-an", "-vf", "blackdetect=d=0.4:pix_th=0.10,freezedetect=n=-60dB:d=2.5", "-f", "null", "-"]);
    const out = r.stderr;
    const blacks = [...out.matchAll(/black_start:([\d.]+) black_end:([\d.]+) black_duration:([\d.]+)/g)].map((m) => ({ start: +m[1], dur: +m[3] }));
    const freezes = [...out.matchAll(/freeze_duration: ([\d.]+)/g)].map((m) => +m[1]);
    const freezeStarts = [...out.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => +m[1]);
    if (blacks.length) blacks.forEach((b) => fail(`Black frames at ${b.start.toFixed(1)} s for ${b.dur.toFixed(1)} s.`));
    else pass("No black frames");
    if (freezes.length) freezes.forEach((d, i) => warn(`Frozen picture at ${(freezeStarts[i] ?? 0).toFixed(1)} s for ${d.toFixed(1)} s.`));
    else pass("No frozen picture");
  }

  // Contact sheet: one frame at the middle of each scene
  try {
    const frames = (episode.scenes ?? []).map((s) => s.durationInFrames ?? 0);
    if (frames.every((f) => f > 0)) {
      const tmp = await mkdtemp(path.join(os.tmpdir(), "qa-sheet-"));
      try {
        let start = 0;
        for (const [i, f] of frames.entries()) {
          const t = (start + f / 2) / 30;
          start += f;
          const r = spawn(ffmpegPath, ["-y", "-loglevel", "error", "-ss", t.toFixed(2), "-i", video, "-frames:v", "1", "-vf", "scale=270:480", path.join(tmp, `f${String(i + 1).padStart(2, "0")}.png`)]);
          if (r.status !== 0) throw new Error(r.stderr);
        }
        const cols = Math.min(frames.length, 6);
        const rows = Math.ceil(frames.length / cols);
        const sheet = path.join(root, "dist", `${outName}.qa-sheet.png`);
        await mkdir(path.dirname(sheet), { recursive: true });
        const r = spawn(ffmpegPath, ["-y", "-loglevel", "error", "-i", path.join(tmp, "f%02d.png"), "-vf", `tile=${cols}x${rows}:padding=8:color=black`, "-frames:v", "1", sheet]);
        if (r.status !== 0) throw new Error(r.stderr);
        pass(`Contact sheet: dist/${outName}.qa-sheet.png (review it by eye)`);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    } else warn("Contact sheet skipped: scene timings missing (run the pipeline first).");
  } catch (e) {
    warn(`Contact sheet failed: ${String(e.message).slice(0, 200)}`);
  }
}

// Report ----------------------------------------------------------------------
const icon = { pass: "PASS", warn: "WARN", fail: "FAIL" };
const count = (l) => results.filter((r) => r.level === l).length;
const verdict = count("fail") ? "FAILED" : count("warn") ? "PASSED with warnings" : "PASSED";
const md = [
  `# QA: ${outName}`,
  "",
  `Result: **${verdict}** (${count("fail")} failed, ${count("warn")} warnings, ${count("pass")} passed)`,
  "",
  ...results.map((r) => `- [${icon[r.level]}] ${r.text}`),
  "",
  "Human review still needed: parallax artefacts, wipe timing, globe framing, music taste, factual accuracy.",
  "",
].join("\n");
await mkdir(path.join(root, "dist"), { recursive: true });
await writeFile(path.join(root, "dist", `${outName}.qa.md`), md, "utf8");
results.filter((r) => r.level !== "pass").forEach((r) => console.log(`${icon[r.level]}: ${r.text}`));
console.log(`QA ${verdict}: ${count("fail")} failed, ${count("warn")} warnings, ${count("pass")} passed -> dist/${outName}.qa.md`);
process.exit(count("fail") ? 1 : 0);

