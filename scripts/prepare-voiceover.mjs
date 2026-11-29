import { spawnSync } from "node:child_process";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2];
const args = process.argv.slice(3);
if (args.length !== 0 && (args.length !== 2 || args[0] !== "--audio-dir")) {
  throw new Error("Usage: node scripts/prepare-voiceover.mjs <episode.json> [--audio-dir <directory>]");
}
const audioDir = args.length ? path.resolve(args[1]) : undefined;
const fps = 30;

if (!input) {
  console.error("Usage: node scripts/prepare-voiceover.mjs <episode.json> [--audio-dir <directory>]");
  process.exit(1);
}

function run(command, args, capture = false) {
  const result = spawnSync(command, args, capture ? { encoding: "utf8" } : { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
  return result.stdout;
}

const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
if (!Array.isArray(episode.scenes) || episode.scenes.length === 0) {
  throw new Error("Episode must contain at least one scene.");
}

const narration = episode.scenes.map((scene) =>
  typeof scene.narration === "string" ? scene.narration.trim() : "",
);
if (narration.some((text) => !text)) {
  throw new Error("Every scene must have non-empty narration.");
}

if (!audioDir && process.platform !== "darwin") {
  throw new Error("Local voiceover generation currently requires macOS and the built-in `say` command.");
}

const episodeName = path.basename(episodePath, path.extname(episodePath));
const slug =
  episodeName === "episode" ? path.basename(path.dirname(episodePath)) : episodeName;
const publicDir = path.join(root, "public", "episodes", slug);
await mkdir(publicDir, { recursive: true });

const tempDir = await mkdtemp(path.join(os.tmpdir(), "news-voiceover-"));
try {
  const audioFiles = [];
  const frameCounts = [];
  for (const [index, text] of narration.entries()) {
    const textPath = path.join(tempDir, `${index}.txt`);
    const audioPath = audioDir
      ? path.join(audioDir, `${String(index + 1).padStart(2, "0")}.wav`)
      : path.join(tempDir, `${index}.aiff`);
    if (!audioDir) {
      await writeFile(textPath, `${text}\n`, "utf8");
      run("say", ["-o", audioPath, "-f", textPath]);
    }
    const duration = Number(
      run(
        "ffprobe",
        ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", audioPath],
        true,
      ).trim(),
    );
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error(`Could not determine narration duration for scene ${index + 1}.`);
    }
    audioFiles.push(audioPath);
    frameCounts.push(Math.ceil(duration * fps) + (index === narration.length - 1 ? fps : 9));
  }

  const inputs = audioFiles.flatMap((audioPath) => ["-i", audioPath]);
  const filters = frameCounts.map(
    (frames, index) =>
      `[${index}:a]aresample=24000,apad,atrim=duration=${frames / fps},asetpts=PTS-STARTPTS[a${index}]`,
  );
  const concatInputs = frameCounts.map((_, index) => `[a${index}]`).join("");
  filters.push(`${concatInputs}concat=n=${frameCounts.length}:v=0:a=1[out]`);
  const wavPath = path.join(publicDir, "voiceover.wav");
  run("ffmpeg", [
    "-y", "-loglevel", "error", ...inputs,
    "-filter_complex", filters.join(";"), "-map", "[out]", "-ac", "1", "-ar", "24000", wavPath,
  ]);
  await writeFile(path.join(publicDir, "voiceover.txt"), `${narration.join("\n\n")}\n`, "utf8");

  episode.scenes = episode.scenes.map((scene, index) => ({
    ...scene,
    durationInFrames: frameCounts[index],
  }));
  episode.durationInFrames = frameCounts.reduce((sum, frames) => sum + frames, 0);
  episode.voiceoverSrc = `episodes/${slug}/voiceover.wav`;
  await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");
  console.log(`Voiceover ready: ${episode.voiceoverSrc} (${(episode.durationInFrames / fps).toFixed(1)} seconds)`);
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
