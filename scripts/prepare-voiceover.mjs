// Builds the narration track and scene timings for an episode.
// Providers (first available wins unless --provider is given):
//   --audio-dir <dir>  pre-made clips 01.wav, 02.wav ... (e.g. Kokoro from Hugging Face)
//   kokoro             Kokoro-82M, open source (Apache 2.0), runs offline on CPU. Default: voice af_heart
//   edge               Microsoft Edge neural voices via msedge-tts (free, no key, needs internet)
//   sapi               Windows built-in speech
//   say                macOS built-in speech
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir, mkdtemp, rm, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alignWords } from "./align-words.mjs";
import { languageInfo, languages } from "./lib/languages.mjs";
import { episodeNames } from "./lib/media.mjs";

const require = createRequire(import.meta.url);
const ffmpegPath = process.env.FFMPEG_PATH || require("ffmpeg-static") || "ffmpeg";
const ffprobePath = process.env.FFPROBE_PATH || require("ffprobe-static").path || "ffprobe";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const usage =
  "Usage: node scripts/prepare-voiceover.mjs <episode.json> [--audio-dir <dir>] [--provider kokoro|edge|sapi|say] [--voice <name>]";
const input = process.argv[2];
if (!input || input.startsWith("--")) {
  console.error(usage);
  process.exit(1);
}

let audioDir;
let provider;
let voice;
let noAlign = false;
let speedArg;
const args = process.argv.slice(3);
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--audio-dir" && args[i + 1]) audioDir = path.resolve(args[++i]);
  else if (args[i] === "--provider" && args[i + 1]) provider = args[++i];
  else if (args[i] === "--voice" && args[i + 1]) voice = args[++i];
  else if (args[i] === "--no-align") noAlign = true;
  else if (args[i] === "--speed" && args[i + 1]) speedArg = Number(args[++i]);
  else throw new Error(`Unknown argument: ${args[i]}\n${usage}`);
}

const fps = 30;
const TAIL_FRAMES = 6; // short gap between scenes
const END_FRAMES = 15; // short hold at the end

function run(command, cmdArgs, capture = false) {
  const result = spawnSync(command, cmdArgs, capture ? { encoding: "utf8" } : { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
  return result.stdout;
}

const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
if (!Array.isArray(episode.scenes) || episode.scenes.length === 0) {
  throw new Error("Episode must contain at least one scene.");
}
const narration = episode.scenes.map((scene) => (typeof scene.narration === "string" ? scene.narration.trim() : ""));
if (narration.some((text) => !text)) throw new Error("Every scene must have non-empty narration.");

const { slug } = episodeNames(episodePath);
const publicDir = path.join(root, "public", "episodes", slug);
await mkdir(publicDir, { recursive: true });

voice = voice || episode.voice;
const language = episode.language ?? "en";
const lang = languageInfo(language);
if (!lang) throw new Error(`Unsupported language "${language}". Use one of: ${Object.keys(languages).join(", ")}.`);
if (language !== "en") console.log(`Language: ${lang.name}`);

// A voice name only applies to the provider it belongs to (Kokoro names look like "af_heart").
const isKokoroVoice = (v) => /^[a-z]{2}_[a-z]+$/.test(v ?? "");
const voiceFor = (name) => {
  if (name === "kokoro") return isKokoroVoice(voice) ? voice : "af_heart";
  if (name === "edge") return voice && !isKokoroVoice(voice) ? voice : lang.edge;
  return voice && !isKokoroVoice(voice) ? voice : undefined;
};

let kokoro;
async function synthKokoro(text, outBase, tempDir) {
  if (!kokoro) {
    const { KokoroTTS } = await import("kokoro-js");
    console.log("Loading Kokoro model (first run downloads ~90 MB)...");
    kokoro = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  }
  const audio = await kokoro.generate(text, { voice: voiceFor("kokoro") });
  const wavPath = path.join(tempDir, `${outBase}.wav`);
  await audio.save(wavPath);
  return wavPath;
}

async function synthEdge(text, outBase, tempDir) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = await import("msedge-tts");
  const tts = new MsEdgeTTS();
  await tts.setMetadata(voiceFor("edge"), OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS);
  const dir = path.join(tempDir, outBase);
  await mkdir(dir, { recursive: true });
  const { audioFilePath } = await tts.toFile(dir, text);
  tts.close?.();
  // Streamed WebM has no duration header; decode to WAV so it can be measured.
  const wavPath = path.join(dir, "audio.wav");
  run(ffmpegPath, ["-y", "-loglevel", "error", "-i", audioFilePath, "-ar", "24000", "-ac", "1", wavPath]);
  return wavPath;
}

async function synthSapi(text, outBase, tempDir) {
  const textPath = path.join(tempDir, `${outBase}.txt`);
  const wavPath = path.join(tempDir, `${outBase}.wav`);
  await writeFile(textPath, text, "utf8");
  const v = voiceFor("sapi");
  const voiceLine = v ? `$s.SelectVoice('${v.replace(/'/g, "''")}');` : "";
  const script =
    `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ${voiceLine}` +
    `$s.SetOutputToWaveFile('${wavPath}'); $s.Speak((Get-Content -Raw -Encoding UTF8 '${textPath}')); $s.Dispose();`;
  run("powershell.exe", ["-NoProfile", "-Command", script]);
  return wavPath;
}

async function synthSay(text, outBase, tempDir) {
  const textPath = path.join(tempDir, `${outBase}.txt`);
  const audioPath = path.join(tempDir, `${outBase}.aiff`);
  await writeFile(textPath, `${text}\n`, "utf8");
  run("say", [...(voiceFor("say") ? ["-v", voiceFor("say")] : []), "-o", audioPath, "-f", textPath]);
  return audioPath;
}

const synths = { kokoro: synthKokoro, edge: synthEdge, sapi: synthSapi, say: synthSay };
const chain = provider
  ? [provider]
  : [...(lang.kokoro ? ["kokoro"] : []), "edge", ...(process.platform === "win32" ? ["sapi"] : []), ...(process.platform === "darwin" ? ["say"] : [])];

function probeDuration(file) {
  const out = run(
    ffprobePath,
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file],
    true,
  );
  const duration = Number(out.trim());
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`Could not read duration of ${file}`);
  return duration;
}

/** Spread word timings over the measured speech duration, weighting by length and punctuation pauses. */
function wordTimings(text, duration) {
  const words = text.split(/\s+/).filter(Boolean);
  const weights = words.map((w) => w.replace(/[^\p{L}\p{N}]/gu, "").length + 2 + (/[.!?]$/.test(w) ? 4 : /[,;:]$/.test(w) ? 2 : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  let t = 0;
  return words.map((word, i) => {
    const start = t;
    t += (weights[i] / total) * duration;
    return { word, start: Number(start.toFixed(3)), end: Number(t.toFixed(3)) };
  });
}

const tempDir = await mkdtemp(path.join(os.tmpdir(), "news-voiceover-"));
try {
  let audioFiles = [];
  let used = audioDir ? "audio-dir" : "";

  if (audioDir) {
    const files = (await readdir(audioDir)).length;
    if (files < narration.length) throw new Error(`Expected ${narration.length} clips in ${audioDir}.`);
    audioFiles = narration.map((_, i) => path.join(audioDir, `${String(i + 1).padStart(2, "0")}.wav`));
  } else {
    const errors = [];
    for (const name of chain) {
      if (!synths[name]) throw new Error(`Unknown provider: ${name}`);
      try {
        const files = [];
        for (const [i, text] of narration.entries()) {
          console.log(`[${name}] scene ${i + 1}/${narration.length}`);
          files.push(await synths[name](text, `s${i}`, tempDir));
        }
        audioFiles = files;
        used = name;
        break;
      } catch (error) {
        errors.push(`${name}: ${error.message}`);
        console.warn(`Provider "${name}" failed (${error.message}); trying next.`);
      }
    }
    if (!audioFiles.length) throw new Error(`No voice provider worked.\n${errors.join("\n")}`);
  }

  // Speed up narration (pitch preserved). Priority: --speed, episode.speed, language default. 1 = off.
  const speed = Math.min(2, Math.max(0.5, speedArg ?? episode.speed ?? lang.speed ?? 1));
  if (speed !== 1 && !audioDir) {
    console.log(`Narration speed: ${speed}x`);
    audioFiles = audioFiles.map((file, i) => {
      const fast = path.join(tempDir, `fast-${i}.wav`);
      run(ffmpegPath, ["-y", "-loglevel", "error", "-i", file, "-filter:a", `atempo=${speed}`, "-ar", "24000", "-ac", "1", fast]);
      return fast;
    });
  }

  const durations = audioFiles.map(probeDuration);
  const frameCounts = durations.map(
    (d, i) => Math.ceil(d * fps) + (i === durations.length - 1 ? END_FRAMES : TAIL_FRAMES),
  );

  const inputs = audioFiles.flatMap((file) => ["-i", file]);
  const filters = frameCounts.map(
    (frames, i) => `[${i}:a]aresample=24000,apad,atrim=duration=${frames / fps},asetpts=PTS-STARTPTS[a${i}]`,
  );
  filters.push(`${frameCounts.map((_, i) => `[a${i}]`).join("")}concat=n=${frameCounts.length}:v=0:a=1[out]`);
  const wavPath = path.join(publicDir, "voiceover.wav");
  run(ffmpegPath, [
    "-y", "-loglevel", "error", ...inputs,
    "-filter_complex", filters.join(";"), "-map", "[out]", "-ac", "1", "-ar", "24000", wavPath,
  ]);
  await writeFile(path.join(publicDir, "voiceover.txt"), `${narration.join("\n\n")}\n`, "utf8");

  const captions = [];
  let aligned = 0;
  for (const [i, text] of narration.entries()) {
    let words;
    if (!noAlign) {
      try {
        words = await alignWords(audioFiles[i], text, ffmpegPath, durations[i], lang.whisper);
        aligned++;
      } catch (error) {
        console.warn(`Scene ${i + 1}: Whisper alignment failed (${error.message}); using estimated timings.`);
      }
    }
    captions.push(words ?? wordTimings(text, durations[i]));
  }
  console.log(`Caption timing: ${aligned}/${narration.length} scenes aligned with Whisper, rest estimated.`);

  episode.scenes = episode.scenes.map((scene, i) => ({
    ...scene,
    durationInFrames: frameCounts[i],
    captionWords: captions[i],
  }));
  episode.durationInFrames = frameCounts.reduce((a, b) => a + b, 0);
  episode.voiceoverSrc = `episodes/${slug}/voiceover.wav`;
  await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");

  const seconds = episode.durationInFrames / fps;
  console.log(`Voiceover ready (${used}): ${episode.voiceoverSrc} — ${seconds.toFixed(1)} s`);
  const target = episode.targetSeconds ?? 60;
  if (seconds > target) console.warn(`Note: ${seconds.toFixed(1)} s is over the ${target} s soft target (allowed if the content needs it).`);
} finally {
  await rm(tempDir, { recursive: true, force: true });
}


