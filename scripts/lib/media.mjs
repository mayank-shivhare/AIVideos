// Shared helpers for the pipeline scripts: paths, bundled ffmpeg/ffprobe, media probing, credits file.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { writeFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const publicDir = path.join(root, "public");
export const ffmpegPath = process.env.FFMPEG_PATH || require("ffmpeg-static") || "ffmpeg";
export const ffprobePath = process.env.FFPROBE_PATH || require("ffprobe-static")?.path || "ffprobe";
export const exists = (p) => access(p).then(() => true, () => false);

/** `episodes/<slug>/episode.json` -> slug; `episodes/<name>.json` -> name. */
export const episodeNames = (episodePath) => {
  const name = path.basename(episodePath, path.extname(episodePath));
  const slug = name === "episode" ? path.basename(path.dirname(episodePath)) : name;
  return { name, slug };
};

export const runFfmpeg = (args) => {
  const r = spawnSync(ffmpegPath, ["-y", "-loglevel", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr || r.error?.message}`);
};

/** Width, height, duration (s) and frame rate of an image or video file. */
export const probe = (file) => {
  const r = spawnSync(
    ffprobePath,
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate:format=duration", "-of", "json", file],
    { encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`ffprobe failed: ${r.stderr || r.error?.message}`);
  const j = JSON.parse(r.stdout);
  const s = j.streams?.[0] ?? {};
  const [num, den] = String(s.r_frame_rate ?? "0/1").split("/").map(Number);
  return {
    width: s.width ?? 0,
    height: s.height ?? 0,
    seconds: Number(j.format?.duration) || 0,
    fps: den ? num / den : 0,
  };
};

/** Rewrites `<name>.credits.md` / `credits.md` from the scene media credits and the music credit. */
export const writeCredits = async (episodePath, episode) => {
  const { name } = episodeNames(episodePath);
  const lines = episode.scenes
    .map((s, i) => (s.media ? `- Scene ${i + 1}: ${s.media.credit ?? s.media.src}` : null))
    .filter(Boolean);
  if (episode.musicCredit) lines.push(`- Music: ${episode.musicCredit}`);
  if (!lines.length) return null;
  const creditsPath = path.join(path.dirname(episodePath), name === "episode" ? "credits.md" : `${name}.credits.md`);
  await writeFile(
    creditsPath,
    `# Media credits\n\n${lines.join("\n")}\n\nCC-BY / CC-BY-SA items require attribution in the post description. Check provider terms before publishing.\n`,
    "utf8",
  );
  return creditsPath;
};

