# AIVideos - Plan v3 (status + per-phase handoff)

Use one chat per phase. Start each new chat with: **"Read PLAN.md. Do Phase N."** Everything a new chat needs is in this file (section 2 is the project primer).

Status: [x] done, [ ] todo, (?) decision needed

---

## 1. Goal and rules

Turn a topic into a professional vertical video (1080x1920, 30 fps) for Instagram Reels and YouTube Shorts. Content types: breaking news, geopolitics, daily finance, how-to, facts and knowledge. It must look like an edited short (footage, photos, motion graphics, maps), **not slides**.

Rules (do not break):
- **No paid APIs.** Open source or free (free tier / free key / free account) only. Every online service needs a fallback.
- **Quality first**, then reliability, then licence. Everything must allow commercial use (no NC/ND licences, no non-commercial models).
- Length follows the content: shorter is better (typically 20-45 s). `targetSeconds` (default 60) only warns; warning above 90 s; `maxSeconds` (default 180) is the only hard stop.
- Safe zones: keep key text out of the bottom ~20 % and right ~12 %.
- Source label on every factual scene; credits file for every media asset; AI images labelled "AI IMAGE" and never used as evidence.
- Decisions made: user is an individual (Remotion is free), voice = Kokoro `af_heart` (US female, natural), no branding for now. User will create free Hugging Face, Pexels and Pixabay accounts (keys: `HF_TOKEN`, `PEXELS_API_KEY`, `PIXABAY_API_KEY`; set in PowerShell e.g. `$env:PEXELS_API_KEY="..."`).

---

## 2. Project primer (read this first in any new chat)

Location: `C:\Users\MShivhare\PyCharmMiscProject\AIVideos` (Windows, PowerShell 5.1, Node 24, no NVIDIA GPU, 16 GB RAM, Intel Iris Xe). Heavy AI (video generation) must run on free hosted GPUs (Hugging Face Spaces, Kaggle, Colab).

### Commands
```
npm install
npm run render:sample                 # full pipeline on episodes/sample.json -> dist/sample.mp4
npm run make -- <slug>                # episodes/<slug>/episode.json -> dist/<slug>.mp4
npm run studio                        # Remotion live preview
npm run typecheck
npm run validate|visuals|voiceover -- <episode.json>
node scripts/generate-depth.mjs <episode.json>
node scripts/make-audio.mjs <episode.json>
npm run aivideo|upscale -- <episode.json>
npm run music [-- <type> --per-type 2 --cc0-only --force]
```
Pipeline order (`scripts/make-episode.mjs`): fetch-data -> validate -> generate-visuals -> generate-blender (optional) -> generate-aivideo (optional) -> upscale (optional) -> generate-depth -> prepare-voiceover -> make-audio -> validate -> remotion render (`--crf=22`) -> thumbnails -> post text.
Flags for `make`: `--no-ai --no-stock --no-photo --no-aivideo --no-blender --no-upscale --force --offline --provider kokoro|edge|sapi|say --voice <name> --audio-dir <dir>`.

### Files
| File | Role |
|---|---|
| `src/video.tsx` | Renderer: Backdrop (video/image/parallax/gradient), Wipe transitions, Stat/Chart/List/Captions components, SceneView, NewsExplainer (audio = `mixSrc ?? voiceoverSrc`) |
| `src/map.tsx` | `map` scene: d3-geo orthographic globe, Natural Earth via `world-atlas`, highlight/points/arrows |
| `src/types.ts` | Episode/scene schema (`NewsEpisode`, `NewsScene`, `MapSpec`, `SceneMedia`...) |
| `src/theme.ts` | Colour themes per `contentType`, fonts |
| `src/root.tsx` | Remotion composition `NewsExplainer`, duration from scene frames |
| `scripts/generate-visuals.mjs` | Per-scene media: Wikimedia -> Openverse (photo), Pexels -> Pixabay (video), FLUX.1-schnell HF Space -> Pollinations (AI image), else gradient. Writes `<name>.credits.md` |
| `scripts/generate-depth.mjs` | Depth Anything V2 Small -> foreground mask PNG (`media.depthSrc`) for parallax |
| `scripts/prepare-voiceover.mjs` | TTS chain kokoro -> edge -> sapi/say (or `--audio-dir`), builds `voiceover.wav`, scene frame counts, Whisper word timings (`captionWords`) |
| `scripts/align-words.mjs` | Whisper (transformers.js, `onnx-community/whisper-tiny.en_timestamped`) alignment |
| `scripts/make-audio.mjs` | ffmpeg mix: voice + music bed (ducked) + whoosh/hit SFX, -14 LUFS -> `mix.wav`, sets `mixSrc` |
| `scripts/validate-episode.mjs` | Schema, files, length rules |
| `scripts/make-episode.mjs` | Orchestrator |
| `scripts/lib/media.mjs` | Shared helpers: bundled ffmpeg/ffprobe, `probe()`, `writeCredits()` (scene media + music) |
| `scripts/generate-aivideo.mjs` | Wan 2.2 image-to-video hero clips via free HF Spaces (`visual: "aivideo"`) |
| `scripts/generate-blender.mjs` + `tools/blender/` | Blender/Eevee 3D hero clips rendered locally, headless (`visual: "blender"`); procedural templates chart3d/line3d/globe from real chartData/map; PNG frames -> bundled ffmpeg; spec JSON kept beside the clip. Sources researched: see `tools/blender/README.md` |
| `scripts/upscale.mjs` | Real-ESRGAN ncnn-vulkan upscaling of small images and AI clips (binary in `tools/`) |
| `scripts/fetch-music.mjs` | CC0/CC BY music library per content type from Openverse -> `public/music/` + credits |
| `scripts/make-thumbnail.mjs`, `src/thumbnail.tsx` | Cover stills (portrait + YouTube) |
| `scripts/make-post.mjs` | `post.md` + `post.json` publishing kit (YouTube, Instagram, TikTok, Facebook, X, pinned comment) from the agent-written episode `social` block; auto text as fallback; sources/credits/disclosures appended automatically |
| `.github/agents/news-infographic-producer.agent.md` | Copilot agent instructions (research, script, schema, QA) |
| `episodes/<slug>/episode.json` | Episode data (git-ignored except `episodes/sample.json`) |
| `public/episodes/<slug>/` | Generated assets: `assets/scene-NN.*`, `voiceover.wav`, `mix.wav` (git-ignored) |
| `public/sfx/`, `public/music/` | Generated SFX (whoosh, hit, riser); music library from `npm run music` (`<type>-NN.mp3`, `credits.json`, `credits.md`) |
| `dist/` | Rendered MP4s (git-ignored) |

### Episode schema (short)
`title, subtitle, accent, contentType (breaking|geopolitics|finance|howto|facts), targetSeconds, maxSeconds, music, sfx, scenes[]`.
Scene: `kind (stat|chart|timeline|compare|bullets|map), label, headline, body, value/unit, chartData[], items[], map{focus,highlight,points,arrows,zoom}, sourceLabel, narration, visual (photo|video|ai|aivideo|blender|none), photoQuery, videoQuery, imagePrompt, motionPrompt, animatePhoto, blender{template,seconds}, motion (parallax|kenburns|static)`. Episode extras: `music{src,volume,swell}`, `riser`. Written by scripts: `media{type,src,credit,aiGenerated,generated3d,depthSrc,seconds,width,height,stillSrc,stillCredit,upscaled,originalSrc}`, `captionWords[]`, `durationInFrames`, episode `durationInFrames`, `voiceoverSrc`, `mixSrc`, `musicCredit`.

### Gotchas (learned the hard way)
- **File tool caching:** after deleting a file, `create_file` may report "already exists". Workaround: create at a temporary name (e.g. `X.new.mjs`) and `Move-Item -Force` over the target; or edit with `replace_string_in_file`.
- **PowerShell 5.1:** `Set-Content -Encoding UTF8` writes a BOM and `Get-Content` without `-Encoding` mangles UTF-8. For text edits use `[IO.File]::ReadAllText((Resolve-Path f).Path)` / `WriteAllText(path, text, (New-Object Text.UTF8Encoding $false))`. Always use full paths with .NET calls (it uses the process cwd, not the PowerShell location). Never reuse a `$t` variable across failed commands (it once overwrote a script with plan text).
- **Dependency pinning:** `@huggingface/transformers` must stay on **3.x** (kokoro-js uses onnxruntime-node 1.21; v4 breaks with "API version [30] not available").
- Kokoro model (~90 MB) and Whisper (~40 MB) and depth (~50 MB) models download on first use and are cached.
- Pollinations free tier rate-limits (HTTP 402/503); FLUX Space works without a token but has a daily quota.
- `ffmpeg-static` and `ffprobe-static` are bundled; do not require system ffmpeg.
- Remotion render prints a Node deprecation warning for `shell: true`; harmless.
- `npm audit` flags `ws` (via msedge-tts); client-side use only, accepted.
- The `get_errors`/search tools can be stale after external edits; verify with `Select-String` in the terminal.
- **Node 24 on Windows:** `process.exit()` while network handles (Gradio client, fetch) are closing can crash with `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)` (non-zero exit). Close clients and let the process end naturally (see generate-aivideo).
- Openverse anonymous API: `page_size` max 20 (else HTTP 401), ~20 requests/min (HTTP 429). Never run two `fetch-music` at once (lock file).
- Real-ESRGAN `realesrgan-x4plus` only supports x4; `realesr-animevideov3` supports x2/x3/x4.

---

## 3. What is DONE

### v1 (analysis fixes)
- [x] All 11 original issues fixed (Windows support, bundled ffmpeg, schema, validation, layout, keys, sample).
- [x] Content-driven length policy (soft target, 180 s hard stop).

### Phase 1 - quality foundations (done)
- [x] Kokoro-82M default voice `af_heart` (open source, offline). Fallbacks: Edge `en-US-AvaNeural`, Windows SAPI, macOS `say`.
- [x] Visual sourcing by intent: Wikimedia Commons + Openverse (real photos, commercial-use licences only), Pexels + Pixabay (portrait stock video, need free keys), FLUX.1-schnell via free HF Space then Pollinations (AI images). Credits file with licence per asset. Verified.

### Phase 2 - cinematic look (done)
- [x] Exact caption timing: Whisper alignment of script words (4/4 scenes aligned in the sample).
- [x] 2.5D parallax on stills (depth-mask foreground layer); `motion` option.
- [x] Scene transitions: accent wipes / flash (no overlap, audio stays in sync).
- [x] Soundtrack: music bed auto-ducked under the voice + whoosh/hit SFX (ffmpeg-synthesised), -14 LUFS (measured -14.4 LUFS, peak -1.5 dBFS).
- [x] `map` scene (3D globe, Natural Earth).
- [x] Render CRF 22 (23 s sample = 20 MB).
- [x] Sample re-rendered: 4 scenes, 23.0 s, 1080x1920 H.264 + AAC. **Not yet visually reviewed by a human.**

### Phase 3 - publishing kit (done)
- [x] `scripts/make-thumbnail.mjs <episode.json> [name]`: Remotion `Thumbnail` (1080x1920) and `ThumbnailYT` (1280x720) compositions in `src/thumbnail.tsx` -> `dist/<name>.thumb.png` and `dist/<name>.thumb-yt.png`. Cover image = photo > AI image > gradient; hook = first headline cut to 6 words; theme tag, accent band, first stat value; text inside the 4:5 centre crop.
- [x] Frame 0 of the video is fully visible (scene 0 skips entry animations, stat shows its final value) so it works as a cover.
- [x] `scripts/make-post.mjs <episode.json>`: `post.md` (`episodes/<slug>/post.md` or `episodes/<name>.post.md`) with YouTube title (<=60), description, Instagram caption, hashtags, pinned comment, attributions, finance/AI disclosures.
- [x] Both steps run after render in `make-episode.mjs`; `npm run thumbnail|post`; README and agent file updated; optional `thumbnail: { text, sceneIndex }` validated.
- [x] Verified on the sample: both PNGs at correct size, post.md generated, typecheck passes. Full `npm run render:sample` not re-run; covers not yet human-reviewed.

### Known gaps from Phases 1-2 (feed into Phase 3/4)
- Synthesised music is basic (works, but real CC0 tracks sound better).
- Map data is 1:110m (coarse for small countries; consider 50m for zoomed views).
- Real-ESRGAN upscaling not done (Wikimedia photos ~1600 px wide are fine for 1080p; small photos are not).
- Visual QA by a human still pending: check parallax artefacts, wipe timing, caption position, globe framing, source-chip overlap.

---

## 4. What is REMAINING

All phases 1-6 are implemented (see change log v3.4). Open items for the future: (a) the full end-to-end Phase 4 run of `sample-finance`, which still needs a free `FRED_API_KEY` (the template `episodes/templates/finance.json` already runs without a key using ECB + CoinGecko); (b) human review items listed at the end of this section; (c) the "Future ideas" list. Update this file (tick boxes + change log) when something changes.

### Phase 4 - Finance and data scenes (implemented, see change log v3.2)
**Goal:** daily finance videos with real, sourced numbers fetched automatically (free sources only).
Tasks:
- [x] `scripts/fetch-data.mjs`: fetch and cache series from free sources: Stooq CSV (indices, FX, commodities, no key), ECB (FX/rates, SDMX/CSV), World Bank API (macro indicators), FRED (free key `FRED_API_KEY`, optional), CoinGecko public API (crypto, no key, rate limited). Return `{ label, unit, source, url, asOf, points[] }`. Avoid Yahoo (terms unclear).
- [x] New scene kinds in `src/types.ts` + `src/video.tsx`: `line` (animated line/area chart with last value + % change badge, up = green / down = red) and `ticker` (3-6 rows: name, value, daily % change, small sparkline). Reuse `chartData` for bars.
- [x] Episode schema: `data: { source: "stooq", symbol: "^spx", range: "5d" }` per scene; `fetch-data` fills `chartData`/`points`, `value`, `unit`, `sourceLabel` ("Stooq · YYYY-MM-DD") and records `asOf`. Validator must fail if `asOf` is older than a configurable staleness (default 4 days) for finance episodes.
- [x] Agent file: finance playbook (numbers first, "not financial advice", never invent figures, state "as of" date and market close).
- [x] Add a `episodes/sample-finance.json` example and README section.
- [ ] **Kept for the future:** full end-to-end `npm run make -- sample-finance` with a free `FRED_API_KEY` (index data). Keyless parts (ECB, CoinGecko) were verified, including a rendered finance template.
Acceptance: `npm run make -- sample-finance` produces a 25-40 s finance video with at least one `line` and one `ticker` scene using fetched data and correct source labels; typecheck passes; fetch failures degrade gracefully (clear error, no fake numbers).
Risks: free data endpoints change; cache raw responses under `episodes/<slug>/data/` so renders are reproducible.
Start prompt: "Read PLAN.md. Do Phase 4 (finance and data scenes)."

### Phase 5 - AI video, upscaling, better music (done, see change log v3.3)
**Goal:** more real motion and polish where quality matters.
Result:
- [x] `scripts/generate-aivideo.mjs`: scenes with `visual: "aivideo"` (max 2) get an AI still (FLUX) which is animated by **Wan 2.2 I2V** on free ZeroGPU Spaces `zerogpu-aoti/wan2-2-fp8da-aoti-faster` -> `r3gm/wan2-2-fp8da-aoti-preview` (`HF_WAN_SPACES` overrides; `/generate_video` endpoint inspected). Output `assets/scene-NN.ai.mp4` (480x832, ~5 s, 16 fps), `media{type:"video", aiGenerated, seconds, stillSrc, stillCredit}`; optional `motionPrompt`; real photos only with `animatePhoto: true`. Verified without a token: 71 s per clip. Quota/timeout/Space-down -> still + parallax (verified with a bogus Space). On-screen label "AI VIDEO".
- [x] Renderer: clips shorter than the scene are slowed (>= 0.6x), then `Freeze` on the last frame with a slow push-in; stock videos now record `seconds` too. Thumbnail uses `media.stillSrc` for AI clips.
- [x] `scripts/upscale.mjs`: Real-ESRGAN ncnn-vulkan (BSD-3) downloaded on demand into `tools/realesrgan/` (git-ignored). Images needing > 1.25x to cover 1080x1920 -> `realesrgan-x4plus` -> `*.up.jpg` (covers 1242x2208); videos < 1000 px wide -> frames -> `realesr-animevideov3` -> 1080x1920 H.264 CRF 16 `*.up.mp4`. Originals kept (`media.originalSrc`, `upscaled: true`); failures keep originals. Verified: AI clip 480x832 -> 1080x1920 on the Iris Xe. Note: x4plus on video is ~45 s/frame on this iGPU (too slow; use `--video-model realesrgan-x4plus` only on a better GPU).
- [x] `scripts/fetch-music.mjs` (`npm run music`): Openverse audio (Freesound/Jamendo/ccMixter) CC0/PDM first, then CC BY; reject list for speech/field recordings/SFX; throttled for the anonymous limit (20 req/min, page_size <= 20); trimmed <= 180 s, faded, -20 LUFS mp3 -> `public/music/<type>-NN.mp3`; `credits.json` + `credits.md` saved after every track; lock file prevents parallel runs. `make-audio` picks a stable per-episode track for the content type and writes `musicCredit` into the episode credits/post. **Tracks are auto-picked: a human must listen and delete bad ones.**
- [x] `make-audio`: music swell (~+3 dB around each scene change, `music.swell: false` to disable) and optional `riser: true` (synthesised riser ending on stat reveals). Verified -14 LUFS / -1.5 dBFS peak with 6 SFX.
- [x] `make` runs AI video and upscale as **optional** steps (failures continue); flags `--no-aivideo`, `--no-upscale`. Sample scene 2 is now an `aivideo` hero shot.
- [x] Kaggle notebook for batch Wan generation (done in v3.4): `tools/kaggle-wan.ipynb` (Wan2.2-TI2V-5B via diffusers, CPU offload, 704x1280, 81 frames) + `scripts/kaggle-wan.mjs export|import` (`npm run kaggle-wan`). Export/import verified locally; the notebook itself is **not yet run on Kaggle** (needs a human with a Kaggle account).
Original task list (for reference):
- [x] **AI video hero shots (1-2 per video):** Wan 2.x image-to-video via a free Hugging Face Space (use `@gradio/client`, inspect the Space's `/api` first; handle ZeroGPU quota and long queues; token via `HF_TOKEN`). New scene field `visual: "aivideo"` (or `heroVideo: true`) that animates the scene's still image into ~4-5 s; output saved to `public/episodes/<slug>/assets/scene-NN.mp4` with `aiGenerated: true`; fallback to parallax if the Space is down. Optional: Kaggle notebook (`tools/kaggle-wan.ipynb`) for batch generation with instructions. Check Wan licence (Apache 2.0) per model version.
- [x] **Upscaling:** Real-ESRGAN ncnn-vulkan (BSD-3, runs on Intel GPU) for photos below ~1500 px height and AI clips from 480p to 1080p. Download the release binary into `tools/` on demand; skip gracefully if unavailable.
- [x] **Music library:** `scripts/fetch-music.mjs` to download a small curated set of CC0 / royalty-free tracks per `contentType` into `public/music/` (sources with a stable free API or direct CC0 files, e.g. Wikimedia Commons CC0 audio, Free Music Archive CC0, Internet Archive). Record licence/credit in `public/music/credits.md`; `make-audio` already picks files that start with the `contentType` name.
- [x] Add speech-aware polish: slight music swell between scenes, optional "riser" before stat reveals.
Acceptance: sample with one `aivideo` scene renders; upscaled assets are >=1080 px wide; music credits recorded; everything degrades gracefully offline.
Start prompt: "Read PLAN.md. Do Phase 5 (AI video, upscaling, music)."

### Phase 6 - QA, languages, templates (done, see change log v3.4)
**Goal:** reliable, repeatable output for daily use.
Result:
- [x] `scripts/qa-episode.mjs` (`npm run qa -- <slug>`): validator, ffprobe (1080x1920, 30 fps, h264, audio, duration), loudness (-14 LUFS +-2, TP <= -1), black and frozen frames, text-length overflow heuristics, caption safe zone (reads the caption box from `src/video.tsx`), credits, contact sheet `dist/<slug>.qa-sheet.png`, report `dist/<slug>.qa.md`. Verified: sample passes (0 failed); a deliberately broken episode fails (exit 1). The overflow check is a character-count heuristic, not a DOM measurement.
- [x] Languages: episode `language` (en, en-GB, en-IN, hi, es, fr, de, pt, ar) via `scripts/lib/languages.mjs`; non-English uses Edge voices and multilingual Whisper (`whisper-base_timestamped`, estimate fallback); font stack with Devanagari/Arabic fallbacks; optional `voice` override; validator checks `language`. **Not yet tested with a real Hindi render** (needs internet and a listen).
- [x] Templates: `episodes/templates/<type>.json` (5 types, with `notes`, `visualStyle`, per-scene `motion`); `npm run template -- <type> <slug> [--language x]` (`scripts/new-episode.mjs`).
- [x] Agent file: QA step, templates/language section, one-line run per type, failure handling.
- [x] Docs: README sections; `npm run doctor` (`scripts/doctor.mjs`).
- [x] Renderer tweak: caption box width 900 -> 880 so captions stay out of the right 12 % safe zone.
- [x] (v3.5) Research and episode-creator review: `scripts/research.mjs` (`npm run research -- "<topic>" --slug <slug>`), a free, keyless, no-LLM digest of Wikipedia background and recent news (GDELT, falling back to Bing News RSS because GDELT times out on this network), written to `episodes/<slug>/research.md`, plus a `sources.md` ledger skeleton (also created by `npm run template`). The validator now fails on leftover template placeholders, so the breaking/geopolitics/howto templates fail validation until filled in (intended; facts and finance templates contain real sources). Agent file: step 0 (template), research via the digest first then targeted page checks, placeholder rule, token-budget guidance, and a fix for a mangled `npm run qa` line.
Original task list (for reference):
- [x] **Automated QA** `scripts/qa-episode.mjs <slug>`: ffprobe (size, fps, codec, audio present, duration vs rules), loudness (target -14 LUFS, peak <= -1 dBTP), contact sheet PNG (frames at each scene midpoint via ffmpeg `tile`), text-overflow check (headline > N chars or measured overflow via a Remotion `still` + DOM measurement), caption-in-safe-zone check, black-frame / frozen-frame detection (`blackdetect`, `freezedetect`), missing credits. Output `dist/<slug>.qa.md`.
- [x] **Multi-language:** narration and captions in other languages: Kokoro (non-English voices where available) and Edge neural voices (e.g. Hindi `hi-IN-SwaraNeural`, `en-IN-NeerjaNeural`); Whisper alignment needs a multilingual model (`onnx-community/whisper-tiny_timestamped` or base) - add `language` in the episode; font stack with Devanagari support (Noto Sans, OFL).
- [x] **Templates per content type:** `episodes/templates/<type>.json` (breaking, geopolitics, finance, howto, facts) with pacing, scene order, kinds and example prompts; the agent copies and fills one. Add per-type visual style strings (`visualStyle`) and default `motion`.
- [x] **Agent hardening:** update the agent file with the final workflow, QA step, failure handling, and a one-line "run it" example per content type.
- [x] **Docs:** final README quick start; optional `npm run doctor` that checks Node, keys (`HF_TOKEN`, `PEXELS_API_KEY`, `PIXABAY_API_KEY`), model caches and internet.
Acceptance: `npm run qa -- sample` passes on the sample and fails correctly on a deliberately broken episode; one template episode per type renders.
Start prompt: "Read PLAN.md. Do Phase 6 (QA, languages, templates)."

### Phase 7 - Channel growth feedback (TODO, from external review, Dec 2026)
Feedback summary: day-one low views are normal; content is easy to scroll past.
- **Strengths to keep:** timely topics, real cited sources (trust), Shorts-appropriate length, no heavy clickbait.
- **Weaknesses:** (1) flat/robotic TTS voice; (2) static visuals (stock photo + text + music, the default "AI news" look); (3) weak hooks (info first, no tension); (4) no personality/point of view; (5) topic mix too broad (oil, stocks, Nvidia, Bitcoin, nature).

Analysis vs. current pipeline (voice = Edge TTS, visuals = Remotion Ken Burns/stills, scripts in `episodes/*.json`):
- Voice and hook are the highest-leverage, cheapest fixes. Motion/charts partly exist already (Phase 4 data scenes, Phase 5 AI clips) and just need to be used more.
- Niche narrowing and hook rewrites are content decisions, no code needed.

| Pri | Task | Where / how | Difficulty |
|---|---|---|---|
| High | Better voice | Try higher-quality neural voices / pacing and emphasis (SSML rate, pitch, pauses) in `make-audio.mjs`; evaluate free options (Kokoro, Piper, XTTS) or a human recording; A/B on 3 episodes | Medium |
| High | Hook in first 1-1.5 s | Add a required `hook` line to the episode schema; scripts open with tension/curiosity (e.g. "Oil just fell 20%... even though the Strait is still blocked."); add a QA check in `qa-episode.mjs` (hook present, <= ~12 words, shown as big text at t=0) | Low |
| High | More dynamic visuals | A visual change every 2-3 s: prefer chart/map/data scenes and AI clips over single stills; shorter scene durations, quick cuts, animated counters; match B-roll tightly to narration; QA warning when a scene > 3 s is a static still | Medium |
| Med | Tighter scripts, clear angle | One angle per episode ("why it matters for prices"); update script-writing prompt/template | Low |
| Med | Single niche for next 20-30 videos | Choose one lane (e.g. "Markets + geopolitics that move prices" or "Global energy and shipping"); add `niche` check to `new-episode.mjs` / topic selection | Low |
| Med | Better on-screen text design and pacing | Revisit caption styling, safe areas, word-by-word timing | Medium |
| Low | Personality / recurring style | Consistent tone, recurring intro/outro phrase, signature visual element | Medium |

Keep: sourcing and credits transparency.
Acceptance: next 5 episodes have a hook line, a visual change at least every 3 s, the new voice, and all stay in the chosen niche; compare retention/views against the previous batch.
Start prompt: "Read PLAN.md. Do Phase 7 (growth feedback: voice, hooks, dynamic visuals)."

---

## 5. Free tool stack (reference)

| Need | Primary | Fallback |
|---|---|---|
| Voice | Kokoro-82M (Apache 2.0, local CPU) | Edge neural voices -> Windows SAPI / macOS say |
| Caption timing | Whisper tiny.en timestamped (transformers.js) | Character-weighted estimate |
| Real photos | Wikimedia Commons, Openverse (no key) | gradient |
| Stock video | Pexels, Pixabay (free keys) | photo / AI image |
| AI images | FLUX.1-schnell HF Space (Apache 2.0) | Pollinations -> gradient |
| Depth / parallax | Depth Anything V2 Small (Apache 2.0, CPU) | Ken Burns zoom |
| Maps | d3-geo + Natural Earth via world-atlas | none |
| Audio mix | ffmpeg (bundled) | none |
| Render | Remotion (free for individuals) | none |
| Research digest | Wikipedia REST + GDELT DOC API (no key) | Bing News RSS (no key); agent web search |
| Data | ECB, CoinGecko, World Bank (keyless); FRED (free key) | cached CSV / clear error, no fake numbers |
| Languages | Edge neural voices + multilingual Whisper | estimated caption timing, SAPI/say |
| QA | ffprobe/ffmpeg (loudnorm, blackdetect, freezedetect) | none |
| Batch AI video | Kaggle notebook, Wan2.2-TI2V-5B (Apache 2.0) | HF Spaces -> still + parallax |
| AI video | Wan 2.2 I2V (Apache 2.0) on free HF ZeroGPU Spaces | still + parallax |
| Upscaling | Real-ESRGAN ncnn-vulkan (BSD-3, Vulkan on Intel iGPU) | original file |
| Music | Openverse CC0/PDM (Freesound etc.), then CC BY | synthesised pad |

Excluded (licence): F5-TTS, XTTS, MusicGen, FLUX.1-dev, SDXL-Turbo, HunyuanVideo (region limits), any NC/ND media.

---

## 6. Change log
- v1: plan created, 11 fixes, renderer and pipeline built; sample rendered.
- v1.1: length policy = soft target 60 s, hard stop 180 s.
- v2: plan regenerated with option research and hardware limits.
- v2.1: Phase 1 done (Kokoro, Wikimedia/Openverse/Pexels/Pixabay/FLUX, credits).
- v2.2: Phase 2 done (Whisper captions, parallax, transitions, music + SFX mix, maps, CRF 22).
- v3: plan rewritten with a project primer, gotchas, and detailed per-phase handoffs (Phases 3-6) for use in separate chats.
- v3.1: Phase 3 done (thumbnails, post text, frame-0 cover).
- v3.2: Phase 4 implemented (fetch-data, `line`/`ticker` scenes, staleness check, sample-finance, agent playbook). Stooq now blocks scripts (browser check), so FRED (free key) is the index source; ECB and CoinGecko verified live. `npm run make -- sample-finance` needs `FRED_API_KEY` for the full run (not yet run end to end).
- v3.3: Phase 5 done: Wan 2.2 AI hero clips (`visual: "aivideo"`, verified 71 s/clip without a token), Real-ESRGAN upscaling (verified 480x832 -> 1080x1920), Openverse CC0 music library + credits, music swell + optional riser, optional pipeline steps, `scripts/lib/media.mjs`. Sample scene 2 is now an AI video. Human review pending: listen to `public/music/*` and watch the AI clip in `dist/sample.mp4`.
- v3.4: Kaggle Wan notebook + export/import script; Phase 6 done: QA script (`npm run qa`), languages (hi, en-IN, es, fr, de, pt, ar), five content-type templates (`npm run template`), `npm run doctor`, agent file and README updated, caption box narrowed to 880 px. Still open: FRED_API_KEY end-to-end run of sample-finance, a real run of the Kaggle notebook, a Hindi render check, human visual/audio review. Verified at the end of v3.4: `npm run typecheck` passes, QA passes on the sample and on a rendered keyless finance template (temporary test files removed).
- v3.5: research and creator review: `npm run research` (Wikipedia + GDELT/Bing News digest, `sources.md` ledger skeleton), template placeholder validation, `npm run template` creates the ledger, agent workflow updated (step 0, digest-first research, token budget, fixed QA line), README section.
- v3.6: social post copy: the agent writes a `social` block per episode (YouTube title/description/hashtags/tags, Instagram, TikTok, Facebook, X, pinned comment; "Social post playbook" in the agent file, step 4b). `make-post` uses it (auto text as fallback), appends sources/credits/disclosures, writes `post.md` + `post.json`; the validator checks lengths/placeholders. Social copy added to the six 2026-12-09 episodes.
- v3.7: people photos + language choice. `scripts/lib/people.mjs` (Wikipedia -> Wikidata: human check, P18 portrait, P27 citizenship; Commons licence check; India-relevance heuristic). `research` adds "People in this story" and "Audience and language" to `research.md` and writes `research.json`. Scene fields `person` / `photoFile` fetch the exact Commons portrait (credited; AI never used for those scenes). `template --language both` creates `<slug>` (en) + `<slug>-hi` (hi). Validator: errors on person + AI visual, warns on a mentioned person without a photo and on an India topic without `language`. Agent: research first, then ONE question prompt (Hindi/English/both; which people photos). Verified: "Virat Kohli" digest found Kohli + Rohit Sharma with GODL-India portraits and flagged India; portrait download + credit verified; typecheck passes.
- v3.8: fact checker + duplicate checker. `scripts/lib/news.mjs` (shared GDELT -> Bing News RSS search). `npm run factcheck -- "<topic>" [--slug s] [--claim "..."]` (`scripts/factcheck.mjs`): coverage (independent outlets, established/wire/official list incl. Indian outlets), debunk scan (fact-checker sites + fake/hoax/misleading words, Hindi too), optional Google Fact Check API (`GOOGLE_FACTCHECK_API_KEY`), ledger check (URLs open, >= 2 publishers, >= 1 established, claims column) and scene sourceLabel vs ledger; verdict corroborated|weak|single-source|disputed|no-coverage -> `factcheck.md/json`, exit 2 on disputed/no-coverage/ledger fail. `npm run dupcheck -- "<topic>"` (`scripts/lib/duplicates.mjs`): word-overlap + shared-people score against all dated episodes (DUPLICATE >= 0.6, SIMILAR >= 0.35), exit 2 on duplicate; also a section in `research.md`. `make` runs the fact-check gate for episodes with `sources.md` (`--accept-factcheck`, `--skip-factcheck`; skipped with `--offline`) and prints a duplicate warning. Agent: fact check + duplicate question before selecting a story. Verified: dupcheck finds btc-bear-market / telangana-nipah and passes a new topic; factcheck PASS on telangana-nipah (ledger 4/4 URLs ok, labels match), PASS on a Kohli topic, single-source WARN on a thin topic. The "disputed" path is not yet seen on live data.
- v3.9: topic scout for breaking news and controversies: `npm run trending -- --geo IN --top 10 --verify 5 [--only breaking|controversy] [--scripts all]` (`scripts/trending.mjs`). Sources (free, keyless): Google Trends trending RSS (per country, search volume), Bing News RSS (breaking/controversy queries, English + Hindi for IN), Wikipedia top pageviews; Reddit returns 403 to scripts (not used). Clusters items, enriches the top 25 with a 2-day coverage search, scores attention + spread + freshness + breaking/controversy signals (SENSITIVE topics penalised), drops non-English/Hindi Indic scripts by default, runs duplicate check and factcheck on the top N -> status READY / NEEDS SOURCES / WAIT / DO NOT USE / SKIP / ALREADY MADE. Report: `episodes/<date>/_scout/trending-<geo>.md/json`. Agent: "Finding stories" step + controversy playbook (debate not sides, attribution, no defamation/communal framing, neutral audience question). Verified on IN (top item READY after fact check, thin items NEEDS SOURCES) and US `--only controversy`.
- v3.10: social connections + auto publish. `scripts/lib/publish.mjs` (YouTube Data API v3 resumable upload + thumbnail + comment, Facebook Page Reels, Instagram Reels via Graph API; no extra deps), `scripts/publish.mjs <slug>` / `npm run publish:pending` (all rendered unpublished episodes of a day; `--only`, `--privacy`, `--schedule`, `--dry-run`, `--force`; state in `<episode>/publish.json`), `npm run auth:youtube` (one-time OAuth, token in `.secrets/`), `make <slug> --publish`. Credentials via `.env`: YOUTUBE_CLIENT_ID/SECRET, FACEBOOK_PAGE_ID/PAGE_TOKEN, INSTAGRAM_USER_ID/TOKEN. TikTok and X stay manual (post.md). Dry-run verified; real uploads not yet tested (need accounts/keys). Unaudited YouTube API projects upload as private.
- v3.12: Threads/TikTok/X auto publish. Full cross-platform plan (per-platform credentials, Meta System User token steps, TikTok Sandbox→Production sequence, Playwright MCP browser-control setup, verification checklist): `.kilo/plans/cross-platform-posting-plan.md`. `scripts/lib/publish.mjs` gained `threads` (container with public `video_url` under `PUBLIC_BASE_URL` + poll + `threads_publish`, `is_made_with_ai`), `tiktok` (creator_info -> FILE_UPLOAD init -> chunked PUT -> status poll; unaudited apps forced `SELF_ONLY` + note, token auto-refresh persisted to `.env`), and `x` (v2 chunked media upload -> `POST /2/tweets` with `made_with_ai`; pay-per-use $0.015/post, token auto-refresh). `make-post` writes a Threads block (500 chars) to `post.md`/`post.json`; validator checks `social.threads`. Browser login alone grants no API access: each platform needs its developer token in `.env` (README table); no browser-scraping uploader (ban/breakage risk). X is the one paid API (documented exception to the no-paid rule, ~1.5c/post, optional). Real uploads not yet tested (need the tokens); flows unit-tested with mocked fetch. Meta token guidance clarified in README: for own-account Facebook/Instagram use a long-lived **System User token** (Business Settings -> System Users; permissions `pages_*`/`publish_video`/`instagram_basic`/`instagram_content_publish`, not the WhatsApp ones; same token string in both `FACEBOOK_PAGE_TOKEN` and `INSTAGRAM_TOKEN`; own-business apps need Standard Access only, no App Review), while **Threads does not accept System User tokens** and keeps its own Threads user token flow.
- v3.14: cross-platform plan completion (code side). `npm run auth:threads` (Meta Threads OAuth on `http://127.0.0.1:53684/callback`: code -> short-lived -> long-lived ~60 d token, persists `THREADS_USER_ID`/`THREADS_TOKEN`; `-- --refresh` refreshes before expiry; needs `THREADS_APP_ID`/`THREADS_APP_SECRET`) and `npm run auth:x` (OAuth 2.0 + PKCE on `http://127.0.0.1:53685/callback`, persists `X_ACCESS_TOKEN`/`X_REFRESH_TOKEN`), sharing `receiveOAuthCode` + exchange helpers in `scripts/lib/publish.mjs`. Threads upload now fails fast: refuses videos outside the repo root and probes `PUBLIC_BASE_URL/<relpath>` (1-byte range GET, 15 s) before creating a container, instead of surfacing an unreachable URL after the ~7 min poll. `npm run publish -- --status` lists per-platform connected/missing (with the auth command to run) without an episode. `doctor` now loads `.env` (it previously reported keys set in `.env`, e.g. `FRED_API_KEY`, as not set) and reports `publish:<platform>` rows. Tests 23/23 (mocked-fetch Threads/X auth flows, probe fail-fast, outside-root guard); typecheck clean. Still owner-blocked, unchanged: real credentials in `.env`, TikTok portal Sandbox setup + screen recording + Production review, Meta System User token, Threads `PUBLIC_BASE_URL` HTTPS hosting, X credit balance; first real posts per platform still to verify.
- v3.13: Shorts cover fix. Root cause of blurry auto-picked frame covers: `thumbnails.set` was called right after upload (YouTube drops it for Shorts unless processing has succeeded) with the landscape `.thumb-yt.png`. Now: poll `processingDetails` until `succeeded`, set the portrait `.thumb-shorts.png` (new `ThumbnailShorts` 2160x3840 composition; `src/thumbnail.tsx` scales all px by `coverScale`), verify `shortsAspectRatio` (polls ~30 s), persist notes in `publish.json`. `npm run fix-thumbs [-- <date>|<slug>] [--dry-run|--verify-only]` backfills already-published Shorts without re-upload (falls back to the existing 1080 `.thumb.png` when scene assets were cleaned). Verified live: all 10 published Shorts (2026-12-14/15) CONFIRMED with `shortsAspectRatio`; typecheck + tests (incl. mocked-fetch thumbnail tests) pass; 2160/1080/720 covers visually checked.
- v3.11: Blender 3D hero clips. Researched repos (all MIT: AleBrito124356/blender-python-toolkit bpt-bars/turntable, AIAydin/earth_sim data globe, bardia-ardakanian/blender-headless-render, matinsizen/ai-3d-animator-skill pipeline; details + rejected repos in `tools/blender/README.md`) and wrote own small procedural templates following their patterns instead of vendoring a whole repo: `tools/blender/{_common,chart3d,line3d,globe}.py` (Eevee, engine-id + AgX detection, PNG sequence at 1080x1920@30). `scripts/generate-blender.mjs` (`npm run blender`, `make --no-blender`, optional step after visuals; `findBlender()` in lib/media via $BLENDER_BIN/PATH/app paths) renders scenes with `visual: "blender"` (max 2, template by kind: map->globe, line->line3d, else chart3d; `blender:{template,seconds}` override) from real chartData/map into `assets/scene-NN.blender.mp4` + `.blender.json` spec + frame still; failures keep the generate-visuals fallback still + parallax. Schema/validator: `blender` visual + template/seconds checks, person scenes forbidden (like ai); renderer labels clips "3D ANIMATION" (`media.generated3d`, not AI). `doctor` reports the Blender install. Agent file: prefer blender for chart/line/map hook scenes. Gitignore exception added so `tools/blender/` is tracked. Render defaults from M1 measurements (Blender 5.3.1): Eevee 50% ~1.6 s/frame (chart3d), 100% ~3.7 s/frame, Cycles CPU 50% ~4.1 s/frame -> default `BLENDER_SCALE=50` (540x960, Real-ESRGAN upscale in `make` finishes at 1080x1920), `BLENDER_ENGINE=cycles` fallback where headless Eevee has no GPU. Globe initially rendered ~8.5 s/frame at 50% (hit the 900 s timeout in the demo run, fallback still kept); after trimming torus/sphere segments + TAA 32 it measures ~1.2 s/frame — demo `episodes/2026-12-15/blender-demo/` (chart3d + globe, Kokoro voice, 12.3 s) rendered from the partial globe frames.
