// Fills in scene.media for an episode using free sources only. Per scene, sources are tried in this order
// (the scene's `visual` preference first, then the rest):
//   photo : person portrait (scene.person / scene.photoFile, Wikidata + Commons) -> Wikimedia Commons -> Openverse
//           (real people/places/events; needs scene.person, scene.photoFile or scene.photoQuery)
//   video : Pexels -> Pixabay stock video             (free keys PEXELS_API_KEY / PIXABAY_API_KEY; scene.videoQuery)
//   ai    : FLUX.1-schnell on a free Hugging Face Space -> Pollinations   (scene.imagePrompt; HF_TOKEN recommended)
//   aivideo: same as ai (the still); scripts/generate-aivideo.mjs then animates it with Wan image-to-video
// If nothing works the renderer draws its animated gradient backdrop. Existing media is kept unless --force.
// Scenes about a real person never fall back to AI images (no fake likenesses): photo -> video -> gradient.
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { episodeNames, probe, writeCredits } from "./lib/media.mjs";
import { commonsFileInfo, lookupPerson } from "./lib/people.mjs";


const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const usage = "Usage: node scripts/generate-visuals.mjs <episode.json> [--force] [--no-ai] [--no-stock] [--no-photo]";
const input = process.argv[2];
if (!input || input.startsWith("--")) {
  console.error(usage);
  process.exit(1);
}
const flags = new Set(process.argv.slice(3));
for (const f of flags) if (!["--force", "--no-ai", "--no-stock", "--no-photo"].includes(f)) throw new Error(`Unknown argument: ${f}\n${usage}`);

const episodePath = path.resolve(input);
const episode = JSON.parse(await readFile(episodePath, "utf8"));
if (!Array.isArray(episode.scenes) || !episode.scenes.length) throw new Error("Episode must contain at least one scene.");

const { slug } = episodeNames(episodePath);
const assetsDir = path.join(root, "public", "episodes", slug, "assets");
await mkdir(assetsDir, { recursive: true });

const { PEXELS_API_KEY, PIXABAY_API_KEY, HF_TOKEN } = process.env;
const HF_FLUX_SPACE = process.env.HF_FLUX_SPACE || "black-forest-labs/FLUX.1-schnell";
const UA = { "User-Agent": "AIVideos/2.0 (personal video project; contact: local)" };
const style =
  episode.visualStyle ||
  "cinematic editorial photograph, dramatic lighting, rich color, vertical 9:16 composition, no text, no logos, no watermark, no identifiable real people";

const exists = (p) => access(p).then(() => true, () => false);
const stripHtml = (s = "") => s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
const getJson = async (url, headers = {}) => {
  const res = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
};
const download = async (url, file, minBytes = 5000) => {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < minBytes) throw new Error("file too small");
  await writeFile(file, buf);
};

/* ----------------------------- photo sources ----------------------------- */

// Exact portrait of a real person: scene.photoFile (a Commons "File:...") or scene.person (name -> Wikidata P18).
async function personPortrait(_query, file, scene) {
  let fileTitle = scene.photoFile;
  let who = scene.person;
  if (!fileTitle && who) {
    const p = await lookupPerson(who);
    if (!p) throw new Error(`"${who}" is not a person on Wikidata`);
    if (!p.photoFile) throw new Error(`no Wikidata portrait for ${p.name}`);
    fileTitle = p.photoFile;
    who = p.name;
  }
  if (!fileTitle) throw new Error("no person/photoFile");
  const info = await commonsFileInfo(fileTitle);
  await download(info.url, file);
  return `Photo${who ? ` of ${who}` : ""}: ${info.artist} / Wikimedia Commons, ${info.license} - ${info.page}`;
}


const usedPhotos = new Set(); // never reuse the same photo in a video

async function wikimedia(query, file) {
  const url =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=20" +
    `&gsrsearch=${encodeURIComponent(`${query} filetype:bitmap`)}&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1600`;
  const data = await getJson(url);
  const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => a.index - b.index);
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info || !["image/jpeg", "image/png"].includes(info.mime)) continue;
    if (usedPhotos.has(info.descriptionurl)) continue;
    // Landscape >= 1000x700, or a portrait (people photos) >= 600x900; upscale.mjs enlarges small ones.
    if (!((info.width >= 1000 && info.height >= 700) || (info.width >= 600 && info.height >= 900))) continue;
    const meta = info.extmetadata ?? {};
    const license = stripHtml(meta.LicenseShortName?.value);
    if (!license || /\b(nc|nd)\b/i.test(license) || /non-?commercial/i.test(license)) continue;
    await download(info.thumburl || info.url, file);
    usedPhotos.add(info.descriptionurl);
    const artist = stripHtml(meta.Artist?.value) || "unknown author";
    return `Photo: ${artist} / Wikimedia Commons, ${license} - ${info.descriptionurl}`;
  }
  throw new Error("no suitable Wikimedia image");
}

async function openverse(query, file) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license_type=commercial,modification&page_size=20&extension=jpg`;
  const data = await getJson(url);
  for (const r of data.results ?? []) {
    if ((r.width ?? 0) < 1000 || usedPhotos.has(r.foreign_landing_url)) continue;
    try {
      await download(r.url, file);
    } catch {
      continue;
    }
    usedPhotos.add(r.foreign_landing_url);
    return `Photo: ${r.creator || "unknown"} via Openverse, ${String(r.license).toUpperCase()} ${r.license_version ?? ""} - ${r.foreign_landing_url}`;
  }
  throw new Error("no suitable Openverse image");
}

/** More related real photos for a photo scene (full-screen slideshow). Never AI images; fewer is fine. */
async function extraPhotos(scene, num, count) {
  const base = scene.photoQuery || scene.person || "";
  const queries = [
    ...(scene.photoQueries ?? []),
    base,
    scene.person && scene.photoQuery ? scene.person : "",
    base && scene.headline ? `${base} ${scene.headline}`.slice(0, 90) : "",
    scene.headline ?? "",
  ].filter((q, i, a) => q && a.indexOf(q) === i);
  const gallery = [];
  for (const q of queries) {
    for (const attempt of [wikimedia, openverse]) {
      if (gallery.length >= count) return gallery;
      const rel = `episodes/${slug}/assets/scene-${num}-${String.fromCharCode(98 + gallery.length)}.jpg`;
      try {
        const credit = await attempt(q, path.join(root, "public", rel));
        gallery.push({ type: "image", src: rel, credit });
        console.log(`Scene ${num}: extra photo ${gallery.length + 1} via ${attempt.name} ("${q}")`);
        if (gallery.length >= count) return gallery;
      } catch {
        // try the next query/source
      }
    }
  }
  return gallery;
}

/* ----------------------------- video sources ----------------------------- */

async function pexels(query, file) {
  if (!PEXELS_API_KEY) throw new Error("PEXELS_API_KEY not set");
  const data = await getJson(
    `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=portrait&size=medium&per_page=8`,
    { Authorization: PEXELS_API_KEY },
  );
  for (const v of data.videos ?? []) {
    const f = (v.video_files ?? [])
      .filter((x) => x.file_type === "video/mp4" && x.height > x.width && x.width <= 1100)
      .sort((a, b) => b.width - a.width)[0];
    if (!f) continue;
    await download(f.link, file, 50000);
    return `Video: ${v.user?.name ?? "unknown"} on Pexels - ${v.url}`;
  }
  throw new Error("no portrait Pexels video");
}

async function pixabay(query, file) {
  if (!PIXABAY_API_KEY) throw new Error("PIXABAY_API_KEY not set");
  const data = await getJson(`https://pixabay.com/api/videos/?key=${PIXABAY_API_KEY}&q=${encodeURIComponent(query)}&per_page=15&safesearch=true`);
  for (const h of data.hits ?? []) {
    const f = [h.videos?.large, h.videos?.medium].find((x) => x?.url && x.height > x.width);
    if (!f) continue;
    await download(f.url, file, 50000);
    return `Video: ${h.user} on Pixabay - ${h.pageURL}`;
  }
  throw new Error("no portrait Pixabay video");
}

/* ------------------------------- AI images ------------------------------- */

async function fluxSpace(prompt, file) {
  const { Client } = await import("@gradio/client");
  const client = await Client.connect(HF_FLUX_SPACE, HF_TOKEN ? { token: HF_TOKEN } : {});
  const result = await client.predict("/infer", {
    prompt,
    seed: 0,
    randomize_seed: true,
    width: 864,
    height: 1536,
    num_inference_steps: 4,
  });
  const img = result.data?.[0];
  const url = typeof img === "string" ? img : img?.url;
  if (!url) throw new Error("Space returned no image");
  await download(url, file, 10000);
  return `AI image: FLUX.1-schnell (Apache 2.0) via Hugging Face Space ${HF_FLUX_SPACE}. Prompt: ${prompt}`;
}

async function pollinations(prompt, file) {
  const seed = Math.floor(Math.random() * 1e6);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1080&height=1920&model=flux&nologo=true&seed=${seed}`;
  let res;
  for (let attempt = 1; attempt <= 2; attempt++) {
    res = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (res.ok || res.status < 500) break;
    await new Promise((r) => setTimeout(r, 4000));
  }
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.startsWith("image/")) throw new Error(`Pollinations HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10000) throw new Error("image too small");
  await writeFile(file, buf);
  return `AI image: FLUX via Pollinations. Prompt: ${prompt}`;
}

/* --------------------------------- driver -------------------------------- */

const sources = {
  photo: {
    enabled: () => !flags.has("--no-photo"),
    query: (s) => s.photoQuery || s.person || (s.photoFile ? "portrait" : undefined),
    type: "image",
    ext: "jpg",
    tries: [personPortrait, wikimedia, openverse],
  },
  video: {
    enabled: () => !flags.has("--no-stock"),
    query: (s) => s.videoQuery || s.mediaQuery,
    type: "video",
    ext: "mp4",
    tries: [pexels, pixabay],
  },
  ai: {
    enabled: () => !flags.has("--no-ai"),
    query: (s) => `${s.imagePrompt || s.headline}, ${style}`,
    type: "image",
    ext: "jpg",
    aiGenerated: true,
    tries: [fluxSpace, pollinations],
  },
};

const wantPhotos = (scene) => (flags.has("--no-photo") ? 1 : Math.max(1, Math.min(5, scene.photoCount ?? 1)));
const isRealPhoto = (scene) => scene.media?.type === "image" && !scene.media.aiGenerated && scene.motion !== "static";
async function addGallery(scene, num) {
  const more = wantPhotos(scene) - 1;
  if (more < 1 || !isRealPhoto(scene) || scene.gallery?.length) return;
  const g = await extraPhotos(scene, num, more);
  if (g.length) scene.gallery = g;
  else console.log(`Scene ${num}: no extra photos found (single image)`);
}

for (const [i, scene] of episode.scenes.entries()) {
  const num = String(i + 1).padStart(2, "0");
  const keep = scene.media && (await exists(path.join(root, "public", scene.media.src)));
  if (keep && !flags.has("--force")) {
    console.log(`Scene ${num}: keeping ${scene.media.src}`);
    await addGallery(scene, num);
    continue;
  }
  delete scene.media;
  delete scene.gallery;
  if (scene.visual === "none" && !scene.photoQuery && !scene.person && !scene.photoFile) {
    console.log(`Scene ${num}: visual "none" - gradient backdrop`);
    continue;
  }

  // "aivideo"/"blender" scenes need a still first (generate-aivideo animates it, generate-blender
  // replaces it with the 3D clip and keeps a frame as stillSrc): an AI image, or a photo when animatePhoto is set.
  const preferred =
    scene.visual === "aivideo" || scene.visual === "blender" ? (scene.animatePhoto && scene.photoQuery ? "photo" : "ai") : scene.visual;
  const aboutPerson = Boolean(scene.person || scene.photoFile);
  const order = (scene.visual === "none" ? ["photo"] : [preferred, "photo", "video", "ai"]).filter(
    (k, idx, arr) => sources[k] && arr.indexOf(k) === idx && !(aboutPerson && k === "ai"),
  );
  let done = false;
  for (const kind of order) {
    const src = sources[kind];
    const q = src.query(scene);
    if (!src.enabled() || !q) continue;
    const rel = `episodes/${slug}/assets/scene-${num}.${src.ext}`;
    for (const attempt of src.tries) {
      if (attempt === personPortrait && !aboutPerson) continue;
      try {
        const credit = await attempt(q, path.join(root, "public", rel), scene);
        scene.media = { type: src.type, src: rel, credit, ...(src.aiGenerated ? { aiGenerated: true } : {}) };
        if (src.type === "video") {
          try {
            const info = probe(path.join(root, "public", rel));
            Object.assign(scene.media, { seconds: Number(info.seconds.toFixed(2)), width: info.width, height: info.height });
          } catch (e) {
            console.warn(`Scene ${num}: could not probe the video (${e.message})`);
          }
        }
        console.log(`Scene ${num}: ${kind} via ${attempt.name}`);
        done = true;
        break;
      } catch (e) {
        console.warn(`Scene ${num}: ${attempt.name} failed (${e.message})`);
      }
    }
    if (done) break;
  }
  if (done) await addGallery(scene, num);
  else console.log(`Scene ${num}: no media - animated gradient backdrop will be used`);
}

await writeFile(episodePath, `${JSON.stringify(episode, null, 2)}\n`, "utf8");
const creditsPath = await writeCredits(episodePath, episode);
if (creditsPath) console.log(`Credits written to ${creditsPath}`);


