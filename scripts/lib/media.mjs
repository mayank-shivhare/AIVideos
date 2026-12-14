// Shared helpers for the pipeline scripts: paths, bundled ffmpeg/ffprobe, media probing, credits file.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { writeFile, access } from "node:fs/promises";
import { existsSync, mkdirSync, readdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const publicDir = path.join(root, "public");

// Remotion only serves files under public/. To keep every file of a video (images, AI clips, voiceover, mix.wav, MP4,
// covers, QA, post text) in ONE folder, public/episodes is a link to episodes/, so "episodes/<date>/<slug>/x" resolves
// to the same file from both sides. Created automatically if missing (junction on Windows, symlink elsewhere).
{
  const link = path.join(publicDir, "episodes");
  if (!existsSync(link)) {
    mkdirSync(path.join(root, "episodes"), { recursive: true });
    mkdirSync(publicDir, { recursive: true });
    symlinkSync(path.join(root, "episodes"), link, "junction");
  }
}
export const ffmpegPath = process.env.FFMPEG_PATH || require("ffmpeg-static") || "ffmpeg";
export const ffprobePath = process.env.FFPROBE_PATH || require("ffprobe-static")?.path || "ffprobe";

/** Optional Blender binary: $BLENDER_BIN (authoritative when set), then PATH, then the usual install spots. Returns { bin, version } or null. */
export const findBlender = () => {
  const candidates = process.env.BLENDER_BIN
    ? [process.env.BLENDER_BIN]
    : [
        "blender",
        "/Applications/Blender.app/Contents/MacOS/Blender",
        "/usr/bin/blender",
        "/opt/blender/blender",
        "C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe",
        "C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe",
        "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe",
      ];
  for (const bin of candidates) {
    if (bin.includes("/") && !existsSync(bin)) continue;
    try {
      const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 15000 });
      const first = (r.stdout || "").split("\n")[0].trim();
      if (r.status === 0 && /^Blender\s/i.test(first)) return { bin, version: first };
    } catch {
      // not runnable; try the next candidate
    }
  }
  return null;
};
export const exists = (p) => access(p).then(() => true, () => false);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Today's date as YYYY-MM-DD (local time). */
export const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Puts a slug under today's date folder (`YYYY-MM-DD/<slug>`) unless it already has one, so a whole day can be deleted at once. */
export const datedSlug = (slug) => {
  if (/^\d{4}-\d{2}-\d{2}[/\\]/.test(slug)) return slug.replace(/\\/g, "/");
  return `${today()}/${slug}`;
};

/**
 * Names for an episode file. All generated, per-video output is date-scoped:
 *   episodes/<slug>/ holds everything for a video: episode.json, assets/, voiceover.*, mix.wav, <base>.mp4, thumbnails, QA, post.
 *   (public/episodes is a link to episodes/ so Remotion can load the media.)  slug = `YYYY-MM-DD/<base>`.
 * `episodes/YYYY-MM-DD/<base>/episode.json` keeps its own date; anything else (e.g. `episodes/sample.json`,
 * or an old undated folder) gets today's date.
 */
export const episodeNames = (episodePath) => {
  const abs = path.resolve(root, episodePath);
  const name = path.basename(abs, path.extname(abs));
  const base = name === "episode" ? path.basename(path.dirname(abs)) : name;
  const parent = name === "episode" ? path.basename(path.dirname(path.dirname(abs))) : "";
  const date = DATE_RE.test(parent) ? parent : today();
  return { name, base, date, slug: `${date}/${base}` };
};

/**
 * Folder that holds everything for one video (episode.json, post.md, credits, MP4, thumbnails, QA report):
 * `episodes/<YYYY-MM-DD>/<base>/`. Flat inputs such as `episodes/sample.json` also write their outputs there.
 */
export const episodeDir = (episodePath) => {
  const { date, base } = episodeNames(episodePath);
  const dir = path.join(root, "episodes", date, base);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** Absolute path for a rendered output, e.g. outFile(ep, ".mp4") -> episodes/<date>/<base>/<base>.mp4. */
export const outFile = (episodePath, suffix) => path.join(episodeDir(episodePath), `${episodeNames(episodePath).base}${suffix}`);

/** @deprecated Old name; outputs no longer go to dist/. */
export const distFile = outFile;

/** Root-relative, forward-slash path (for logs and CLI args). */
export const relPath = (abs) => path.relative(root, abs).split(path.sep).join("/");

/**
 * Resolves a CLI argument to an episode file (relative to root): a .json path, `YYYY-MM-DD/<slug>`, `<slug>`
 * (newest dated folder wins, then a legacy `episodes/<slug>/`), or `episodes/<slug>.json`.
 */
export const resolveEpisode = (arg) => {
  if (arg.endsWith(".json")) return arg;
  const s = arg.replace(/\\/g, "/").replace(/^episodes\//, "").replace(/\/$/, "");
  const folder = (p) => `episodes/${p}/episode.json`;
  if (existsSync(path.join(root, folder(s)))) return folder(s);
  const dates = existsSync(path.join(root, "episodes"))
    ? readdirSync(path.join(root, "episodes")).filter((d) => DATE_RE.test(d)).sort().reverse()
    : [];
  for (const d of dates) if (existsSync(path.join(root, folder(`${d}/${s}`)))) return folder(`${d}/${s}`);
  if (existsSync(path.join(root, `episodes/${s}.json`))) return `episodes/${s}.json`;
  return folder(s);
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
    .flatMap((s, i) => [
      s.media ? `- Scene ${i + 1}: ${s.media.credit ?? s.media.src}` : null,
      ...(s.gallery ?? []).map((g, k) => `- Scene ${i + 1} (photo ${k + 2}): ${g.credit ?? g.src}`),
    ])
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