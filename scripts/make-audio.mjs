// Builds the final soundtrack for an episode with ffmpeg only (no paid tools):
//   voiceover + music bed (auto-ducked under the voice) + whoosh/hit sound effects, loudness-normalised to -14 LUFS.
// Music: episode.music.src, else a file in public/music/ named <contentType>-*.mp3 (scripts/fetch-music.mjs), else a synthesised pad.
// The bed swells slightly at scene changes (music.swell: false to disable); "riser": true adds a riser before stat reveals.
// Set "music": false and/or "sfx": false in the episode to disable.
// Usage: node scripts/make-audio.mjs <episode.json>
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFile, writeFile, readdir, access, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { episodeNames, writeCredits } from "./lib/media.mjs";

const require = createRequire(import.meta.url);
const ffmpeg = process.env.FFMPEG_PATH || require("ffmpeg-static") || "ffmpeg";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2];
if (!input || input.startsWith("--")) {
  console.error("Usage: node scripts/make-audio.mjs <episode.json>");
  process.exit(1);
}

const run = (args) => {
  const r = spawnSync(ffmpeg, ["-y", "-loglevel", "error", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
};
const exists = (p) => access(p).then(() => true, () => false);

const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
const { slug } = episodeNames(episodePath);
if (!episode.voiceoverSrc) throw new Error("Run prepare-voiceover first (no voiceoverSrc).");
const fps = 30;
const publicDir = path.join(root, "public");
const voicePath = path.join(publicDir, episode.voiceoverSrc);
const totalSec = (episode.durationInFrames ?? 0) / fps;
if (!totalSec) throw new Error("Episode has no durationInFrames.");

/* ---------------------------- sound effects ----------------------------- */
const sfxDir = path.join(publicDir, "sfx");
await mkdir(sfxDir, { recursive: true });
const whoosh = path.join(sfxDir, "whoosh.wav");
const hit = path.join(sfxDir, "hit.wav");
if (!(await exists(whoosh))) {
  run(["-f", "lavfi", "-i", "anoisesrc=d=0.8:c=pink:r=48000:a=0.5", "-af",
    "highpass=f=250,lowpass=f=5000,afade=t=in:d=0.45:curve=qsin,afade=t=out:st=0.4:d=0.4:curve=exp,volume=1.6", "-ac", "2", whoosh]);
}
if (!(await exists(hit))) {
  run(["-f", "lavfi", "-i", "sine=f=55:d=0.7:r=48000", "-af", "afade=t=out:st=0:d=0.7:curve=exp,volume=2.2", "-ac", "2", hit]);
}
// Riser: 1.2 s rising tone + filtered noise that ends exactly on the reveal.
const riser = path.join(sfxDir, "riser.wav");
if (!(await exists(riser))) {
  run(["-f", "lavfi", "-i", "aevalsrc=0.25*sin(2*PI*(180*t+260*t*t))+0.12*sin(2*PI*(360*t+520*t*t)):d=1.2:s=48000",
    "-f", "lavfi", "-i", "anoisesrc=d=1.2:c=white:r=48000:a=0.25",
    "-filter_complex", "[1:a]highpass=f=1500,lowpass=f=7000[n];[0:a][n]amix=inputs=2:normalize=0,afade=t=in:d=1.1:curve=exp,afade=t=out:st=1.12:d=0.08,volume=1.4",
    "-ac", "2", riser]);
}

/* ------------------------------- music bed ------------------------------ */
const chords = {
  breaking: [73.42, 110, 174.61, 220],
  geopolitics: [73.42, 110, 146.83, 174.61],
  finance: [110, 130.81, 164.81, 196],
  tech: [92.5, 138.59, 185, 277.18],
  business: [87.31, 130.81, 174.61, 220],
  howto: [130.81, 164.81, 196, 246.94],
  facts: [98, 123.47, 146.83, 185],
};
let music = null;
let musicVolume = 1;
let loop = false;
let musicCredit;
if (episode.music !== false) {
  const wanted = episode.music?.src ? path.join(publicDir, episode.music.src) : null;
  if (wanted && (await exists(wanted))) {
    music = wanted;
    loop = true;
    musicVolume = episode.music?.volume ?? 0.16;
  } else {
    const dir = path.join(publicDir, "music");
    const files = (await exists(dir)) ? (await readdir(dir)).filter((f) => /\.(mp3|wav|ogg|m4a)$/i.test(f)).sort() : [];
    const matching = files.filter((f) => f.toLowerCase().startsWith(episode.contentType ?? ""));
    const pool = matching.length ? matching : files;
    // Stable pick per episode, so different episodes get different tracks but re-renders keep theirs.
    const hash = [...episodeNames(episodePath).base].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    const pick = pool.length ? pool[hash % pool.length] : undefined;
    if (pick) {
      music = path.join(dir, pick);
      loop = true;
      musicVolume = episode.music?.volume ?? 0.16;
    } else {
      const notes = chords[episode.contentType] ?? chords.facts;
      const expr = notes.map((f, i) => `${(0.32 / (1 + i * 0.45)).toFixed(3)}*sin(2*PI*${f}*t)`).join("+");
      music = path.join(publicDir, "episodes", slug, "music-bed.wav");
      run(["-f", "lavfi", "-i", `aevalsrc=${expr}:d=${(totalSec + 3).toFixed(1)}:s=48000`, "-af",
        "lowpass=f=1500,tremolo=f=0.25:d=0.4,aecho=0.8:0.6:700:0.35,volume=0.55", "-ac", "2", music]);
      musicVolume = 1;
    }
  }
}

/* --------------------------------- mix ---------------------------------- */
// Music credit (tracks from fetch-music) for credits.md / post text.
if (music && path.dirname(music) === path.join(publicDir, "music")) {
  try {
    const c = JSON.parse(await readFile(path.join(publicDir, "music", "credits.json"), "utf8"))[path.basename(music)];
    if (c) musicCredit = `"${c.title}" by ${c.creator}, ${c.license} (${c.source}) - ${c.url}`;
  } catch {
    // no credits.json: user-supplied track
  }
}
// Scene boundaries (seconds) for the music swell and the SFX.
const bounds = [];
{
  let cursor = 0;
  for (const scene of episode.scenes) {
    bounds.push(cursor / fps);
    cursor += scene.durationInFrames ?? 0;
  }
}
const inputs = ["-i", voicePath];
const filters = [
  "[0:a]aresample=48000,aformat=channel_layouts=stereo[v1]",
];
const mixLabels = ["[v1]"];
let n = 1;
if (music) {
  // Bound the (possibly looped) music input to the episode length so the filter graph can finish.
  inputs.push(...(loop ? ["-stream_loop", "-1"] : []), "-t", totalSec.toFixed(2), "-i", music);
  // Speech-aware swell: the bed lifts ~+3 dB for about a second around each scene change (where the voice pauses).
  const swells = episode.music?.swell === false ? [] : bounds.slice(1);
  const swell = swells.length
    ? `,volume='1+0.4*(${swells.map((t) => `max(0,1-abs(t-${t.toFixed(2)})/0.6)`).join("+")})':eval=frame`
    : "";
  filters.push(
    `[${n}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${musicVolume},atrim=0:${totalSec.toFixed(2)},asetpts=PTS-STARTPTS${swell},` +
      `afade=t=in:d=1,afade=t=out:st=${Math.max(0, totalSec - 1.5).toFixed(2)}:d=1.5[m]`,
    "[m]anull[md]",
  );
  mixLabels.push("[md]");
  n++;
} else {
  filters[0] = "[0:a]aresample=48000,aformat=channel_layouts=stereo[v1]";
}
let sfxCount = 0;
if (episode.sfx !== false) {
  for (const [i, scene] of episode.scenes.entries()) {
    const start = bounds[i];
    const events = [];
    if (i > 0) events.push([whoosh, Math.max(0, start - 0.12), 0.5]);
    if (scene.kind === "stat") events.push([hit, start + 0.15, 0.55]);
    // Optional riser that ends on the stat reveal (episode.riser: true).
    if (episode.riser && scene.kind === "stat" && start - 1.05 > 0) events.push([riser, start + 0.15 - 1.2, 0.35]);
    for (const [file, at, vol] of events) {
      inputs.push("-i", file);
      const ms = Math.round(at * 1000);
      filters.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${vol},adelay=${ms}|${ms}[s${n}]`);
      mixLabels.push(`[s${n}]`);
      n++;
      sfxCount++;
    }
  }
}
filters.push(`${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[out]`);

const outPath = path.join(publicDir, "episodes", slug, "mix.wav");
run([...inputs, "-filter_complex", filters.join(";"), "-map", "[out]", "-t", totalSec.toFixed(2), "-ar", "48000", "-ac", "2", outPath]);

episode.mixSrc = `episodes/${slug}/mix.wav`;
if (musicCredit) episode.musicCredit = musicCredit;
else delete episode.musicCredit;
await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");
await writeCredits(episodePath, episode);
console.log(`Soundtrack ready: ${episode.mixSrc} (music: ${music ? path.basename(music) : "off"}, ${sfxCount} sound effects, -14 LUFS)`);

