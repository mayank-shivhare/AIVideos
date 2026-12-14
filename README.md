# AI Short-Video Studio

Turns a topic into a short vertical (1080×1920) video for Instagram Reels and YouTube Shorts, using **only free tools**. Built on Remotion, with a GitHub Copilot agent that researches, writes, and produces the episode.

Content types: breaking news, geopolitics, daily finance, how-to, facts/knowledge. See [PLAN.md](PLAN.md) for the roadmap.

## What the videos look like
Full-bleed footage or imagery (slow zoom) under a dark grade, big animated headline, animated graphics (count-up stat, bar chart, timeline, compare, steps), word-by-word captions timed with Whisper, 2.5D parallax on photos, accent-wipe transitions, 3D globe map scenes, music with sound effects (auto-ducked, -14 LUFS), progress bar, source chip, per-type colour theme. Key text avoids the bottom ~20 % where platform UI sits.

## Requirements
- Node.js 20+ and npm. Run `npm install` once. `ffmpeg` and `ffprobe` are bundled; no PATH setup needed.
- Narration: **Kokoro-82M** (open source, Apache 2.0, runs offline on CPU; default voice `af_heart`, a natural US female; ~90 MB model downloads on first run). Fallbacks: Edge neural voices (`en-US-AvaNeural`), then Windows speech / macOS `say`.

## Quick start
```sh
npm install
npm run render:sample          # renders episodes/<today>/sample/sample.mp4
npm run studio                 # live preview in the browser
```
With Copilot: choose **News Infographic Producer** and give it a topic, e.g. *"Daily finance recap, 30 seconds"*.

Manual flow for `episodes/<slug>/episode.json` (format: [episodes/sample.json](episodes/sample.json)):
```sh
npm run make -- <slug>         # data → validate → visuals → AI video → upscale → depth → voiceover → audio → validate → render → thumbnails → post text
npm run thumbnail -- <episode.json> [name]   # episodes/<date>/<slug>/<slug>.thumb.png (1080x1920) + .thumb-yt.png (1280x720)
npm run post -- <episode.json>            # post.md: YouTube/Instagram text, hashtags, attributions
```
Options: `--no-ai`, `--no-stock`, `--no-photo`, `--no-aivideo`, `--no-blender`, `--no-upscale`, `--force` (re-fetch visuals), `--provider kokoro|edge|sapi|say`, `--voice <name>`, `--audio-dir <dir>` (your own clips `01.wav`, `02.wav`, …).
Individual steps: `npm run validate|visuals|voiceover -- episodes/<slug>/episode.json`.

## Rule: known people and celebrities always get their photo

Any known person (politician, cricketer, CEO, celebrity: anyone with a Wikidata human entry that `npm run research`
lists under "People in this story") who is named in a video must be shown in a real photo, never an AI image.
Put `"visual": "photo", "person": "<Name>", "photoFile": "File:<Commons file>.jpg"` on the scene that names them
(the research digest prints the exact fields). `npm run validate` (and therefore `npm run make`) fails with an error
when such a person is named but not pictured; it only warns when no freely licensed portrait exists yet.
Check the QA contact sheet to confirm the photo shows the right person. Credits are added automatically.

## Free sources of visuals
Per scene, set `visual` (`photo` | `video` | `ai` | `aivideo` | `none`) as the preferred source; the others are fallbacks.

| Source | Scene field | Setup | Notes |
|---|---|---|---|
| **Wikimedia Commons**, Openverse (real photos: people, places, events, maps, NASA) | `photoQuery` | none | Only commercial-use licences (no NC/ND). CC-BY needs attribution: see `credits.md` |
| **Pexels**, Pixabay (portrait stock video) | `videoQuery` | free keys `PEXELS_API_KEY`, `PIXABAY_API_KEY` | Free commercial licences |
| **FLUX.1-schnell** (Apache 2.0) on a free Hugging Face Space, then Pollinations | `imagePrompt` | optional free `HF_TOKEN` for more quota | Conceptual art only; shown as "AI IMAGE" |
| **Blender 3D clip** (Eevee, local render) | `visual: "blender"` | [Blender](https://www.blender.org) install (`brew install --cask blender`, or set `BLENDER_BIN`) | Procedural templates in `tools/blender/`: 3D bars, tube line chart, globe with markers/arcs. Shown as "3D ANIMATION" |
| Animated gradient | n/a | built in | Used when nothing else is available |

Set keys in PowerShell, e.g. `$env:PEXELS_API_KEY="..."`. AI images are illustrative, not evidence: never use them to depict real people or events as fact; use `photo` for those.

## Scene types and effects
`stat`, `chart`, `timeline`, `compare`, `bullets`, and `map` (`"map": { "focus": ["Iran"], "highlight": [...], "points": [{ "name": "Hormuz", "lon": 56.3, "lat": 26.6 }], "arrows": [{ "from": [lon, lat], "to": [lon, lat], "label": "..." }] }`; country names as in Natural Earth, e.g. `United States of America`). Per scene `motion`: `parallax` (default for photos/AI images), `kenburns`, `static`.
## Sound
`make-audio` mixes voice + music + whoosh/hit effects, ducks the music under speech and normalises to -14 LUFS. The bed lifts slightly (~+3 dB) at scene changes; disable with `"music": { "swell": false }`. Add `"riser": true` to the episode for a short riser that lands on each stat reveal. Music: `"music": { "src": "music/track.mp3", "volume": 0.16 }`, else a `public/music/<contentType>-NN.mp3` track (chosen per episode), else a synthesised ambient bed. Disable with `"music": false` / `"sfx": false`.

Music library: `npm run music` downloads 2 commercial-use tracks per content type (Openverse: Freesound, Jamendo, ccMixter; CC0/Public Domain preferred, then CC BY) into `public/music/`, trimmed, faded and levelled. Licences go to `public/music/credits.md`; the track used is added to the episode credits and post text. Options: `npm run music -- finance --per-type 3`, `--cc0-only`, `--force`. **Listen before publishing**; delete tracks you don't like and rerun to replace them.
## Length
Length follows the content. 60 s is only a soft target (`targetSeconds` per episode): going over just prints a warning. The only hard stop is `maxSeconds` (default 180 s, the YouTube Shorts limit); Instagram Reels classic limit is 90 s, so you get a warning above that. Shorter retains better, so aim for 20–45 s unless the topic needs more.

## Optional music (old notes)
Put a royalty-free file in `public/music/` and add `"music": { "src": "music/track.mp3", "volume": 0.08 }` to the episode. Check the licence (e.g. YouTube Audio Library, Pixabay Music).

## AI video hero shots and upscaling
- `"visual": "aivideo"` (1-2 scenes per video): the scene gets an AI still (FLUX), then `generate-aivideo` animates it into a ~5 s clip with **Wan 2.2 image-to-video** (Apache 2.0) on a free Hugging Face ZeroGPU Space (`zerogpu-aoti/wan2-2-fp8da-aoti-faster`, then `r3gm/wan2-2-fp8da-aoti-preview`; override with `HF_WAN_SPACES`). Optional `motionPrompt` says what should move. Takes ~1-3 min per clip; works without a token, but a free `HF_TOKEN` gives far more daily GPU quota. Clips are labelled "AI VIDEO", slowed to fit the scene, then hold the last frame. Real photos are not animated unless `"animatePhoto": true`. On quota/queue/timeout errors the still is kept (parallax).
- `upscale` uses **Real-ESRGAN ncnn-vulkan** (BSD-3; Vulkan, works on Intel iGPUs; ~45 MB, downloaded once into `tools/`). Images that would be enlarged > 1.25x to fill 1080x1920 and videos under 1000 px wide are upscaled (`realesrgan-x4plus`; `--video-model realesr-animevideov3` is faster); originals kept in `media.originalSrc`. Skipped with a warning if unavailable.
- `make` runs both automatically; skip with `--no-aivideo` / `--no-upscale`. Individually: `npm run aivideo|upscale -- <episode.json>`.

## Blender 3D hero clips (optional, local)

- `"visual": "blender"` (1-2 scenes per video) renders a short (~4s, `blender.seconds` 1-10) vertical clip **locally in Blender/Eevee** — no network, no quota, deterministic. Templates in `tools/blender/` (researched Dec 2026, see `tools/blender/README.md` for sources): `chart3d` (extruded bars growing in), `line3d` (tube line revealed left→right), `globe` (graticule globe with `map.points`/`map.arrows` markers and arcs). Template defaults by kind (`map`→globe, `line`→line3d, otherwise chart3d); override with `blender: { template, seconds }`. Data comes from the scene's real `chartData`/`map`, so it stays factual — it is labelled "3D ANIMATION", needs no AI label, and the validator forbids it on person scenes. Best for the hook scene of geopolitics/finance/how-to episodes; skip it for people-led breaking news.
- Setup: install Blender once (`brew install --cask blender` on macOS; `BLENDER_BIN` overrides the binary). `npm run doctor` reports it. Without Blender the step warns and keeps the fallback still + parallax, exactly like a failed AI clip. Run `make` with `--no-blender` to skip, or `npm run blender -- <episode.json>` standalone. Rendering is Eevee at `BLENDER_SCALE` (default 50% = 540×960, then the usual Real-ESRGAN upscale to 1080×1920 in `make`); measured on Apple M1 ≈ 1.6 s/frame at 50% (≈3 min per 4s clip; 100% ≈ 3.7 s/frame — set `BLENDER_SCALE=100` on a discrete GPU, `BLENDER_ENGINE=cycles` for CPU Cycles where headless Eevee has no GPU).
- Output: `assets/scene-NN.blender.mp4` (+ a representative frame `scene-NN.blender.jpg` used as the cover still) and the reproducible render spec `scene-NN.blender.json`.

## Files
Episodes live in `episodes/` (git-ignored except the sample), everything for one video (images, clips, voiceover, mix, MP4, covers, QA, post text) in its own folder `episodes/<date>/<slug>/`. `public/episodes` is an auto-created link to `episodes/` so Remotion can load the media. Nothing is published automatically; review the MP4, `sources.md` and `credits.md`, then post manually.

**Date folders.** Everything generated for a video goes into a folder named after its date (YYYY-MM-DD):
`episodes/<date>/<slug>/` (episode.json, research/sources/credits/post .md, `<slug>.mp4`, `<slug>.thumb*.png`, `<slug>.qa.md`, `<slug>.qa-sheet.png`, `assets/`, `voiceover.wav`, `mix.wav`). `npm run template` creates
the episode under today's date; commands accept `<slug>` (newest date wins) or `<date>/<slug>`. Flat episodes such as `episodes/sample.json`
stay put, but their output goes under today's date. Permanent content (`public/music`, `public/sfx`, `episodes/templates`) is not dated.
- `npm run clean -- --days 7` lists date folders older than 7 days in legacy `dist/`; add `--yes` to delete, `--episodes` to include `episodes/`.
- `npm run organize` moves old undated content into date folders and legacy `dist/<date>/<slug>.*` outputs into `episodes/<date>/<slug>/` (safe to re-run).

## Notes
- Edge voices use an unofficial Microsoft endpoint: free, but without guarantees. For a fully offline voice, see the future upgrades in PLAN.md.
- Remotion is free for individuals and small teams; check its licence for larger companies.

## Publishing kit

`make` also writes covers (`<slug>.thumb.png`, `<slug>.thumb-yt.png` in the episode folder) and `post.md` (`episodes/<slug>/post.md`, or `episodes/<name>.post.md` for flat files). Optional episode override: `thumbnail: { text: "3-6 word hook", sceneIndex: 0 }`. Frame 0 of the video is fully visible, so it also works as a cover. Finance posts get a "not financial advice" line; AI imagery gets a disclosure line.

## Publishing (auto upload)

`npm run publish -- <slug>` uploads the rendered MP4 + `post.json` text to every connected platform; `npm run publish:pending [-- <YYYY-MM-DD>]` does all rendered, unpublished episodes of a day (default today, good for Windows Task Scheduler); `npm run make -- <slug> --publish` publishes right after rendering. Flags: `--only youtube,instagram,facebook`, `--privacy public|unlisted|private`, `--schedule <ISO time>` (YouTube), `--dry-run`, `--force`. Results go to `<episode>/publish.json` so nothing is posted twice. Unconnected platforms are skipped. TikTok and X have no practical free upload API: paste from `post.md`.

Put credentials in `AIVideos/.env` (git-ignored):

| Platform | Variables | Setup |
|---|---|---|
| YouTube Shorts | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | Google Cloud: enable YouTube Data API v3, create an OAuth client of type Desktop app, then run `npm run auth:youtube` once. Note: unaudited API projects upload as private until Google audits the project. |
| Facebook Reels | `FACEBOOK_PAGE_ID`, `FACEBOOK_PAGE_TOKEN` | Meta developer app, long-lived Page token with `pages_manage_posts`, `pages_read_engagement`, `publish_video`. |
| Instagram Reels | `INSTAGRAM_USER_ID`, `INSTAGRAM_TOKEN` | Instagram Business/Creator account linked to a Facebook Page; token with `instagram_content_publish`. |