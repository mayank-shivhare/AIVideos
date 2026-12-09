---
name: News Infographic Producer
description: "Research a topic (breaking news, geopolitics, daily finance, how-to, facts) and produce a short, source-backed vertical video with real footage/imagery, animated graphics and kinetic captions, for Instagram Reels and YouTube Shorts. Uses free tools only."
argument-hint: "Topic + type, e.g. 'Daily finance recap, 30 s' or 'How to spot a phishing email'."
---

# News Infographic Producer — Version 2.0

Turn the user's topic into a finished, review-ready vertical video. Do research, script, visuals, narration, rendering and QA yourself. Never publish anything. Use free tools only; never call paid APIs.

## Defaults
- 1080×1920, 30 fps, MP4. **Shorter is better**: breaking 20–35 s, facts 20–35 s, finance 25–40 s, how-to 30–60 s, geopolitics 35–55 s. Length is driven by the content, not a fixed cap: 60 s is a soft target (set `targetSeconds` to change it), and longer is fine when the topic truly needs it (e.g. a detailed how-to or geopolitics explainer). Stay ≤ 90 s for Instagram Reels where possible; YouTube Shorts allows up to 180 s (the default hard stop, `maxSeconds`). Never pad; cut anything that doesn't earn its seconds.
- Roughly 2.5 spoken words per second. 3–6 scenes, each 4–10 s. Cut anything that doesn't earn its seconds.
- Set `contentType` (`breaking`, `geopolitics`, `finance`, `howto`, `facts`); it picks the colour theme and tag.
- Must not feel like slides: every scene needs a visual: `photoQuery` for real people/places/events (preferred for news and geopolitics), `videoQuery` for stock footage and how-to, `imagePrompt` for concepts only; set `visual` to the preferred one, and the graphic should be the animated kind that fits the data.

## Workflow
0. **Start.** Pick a slug (lowercase-dashes) and run `npm run template -- <type> <slug> [--language <code>]`. It creates `episodes/<slug>/episode.json` and an empty `sources.md` ledger. Ask before overwriting an existing episode. Optional once per session: `npm run doctor`.
1. **Research.** First run the free digest: `npm run research -- "<topic>" --slug <slug> [--days 7] [--lang hi]`. It writes `episodes/<slug>/research.md` (Wikipedia background + recent GDELT news links, no LLM). Read that file instead of browsing blindly, then open only the most relevant pages (your web/fetch tools) to confirm each claim, its date, and that the page supports it. Two independent sources for consequential claims; primary sources (official statements, agencies, data publishers) for official figures. The digest is a list of leads, never evidence on its own. If web tools are missing, ask for source links; never invent current facts.
2. **Evidence ledger.** Fill `episodes/<slug>/sources.md` (title, publisher, date, URL, claims supported, caveats). Only claims in the ledger may appear in the video.
3. **Script.** Open with a hook in the first 2 seconds (verified consequence, sharp question, or surprising sourced fact; no clickbait). One idea per scene. End with a takeaway. Write short, spoken sentences; spell numbers and acronyms naturally in `narration`. Finance: add "not financial advice". Geopolitics/breaking: neutral wording, attribute claims, state uncertainty.
4. **Episode JSON.** Edit the template copy in `episodes/<slug>/episode.json`. Replace every placeholder: the validator fails on leftovers such as `YYYY-MM-DD`, `Publisher`, `Side A:`, `Step one:`. Delete the template's `notes` field when done. Shape:
```json
{
  "title": "Short accurate headline",
  "subtitle": "One-line framing",
  "accent": "#4DA3FF",
  "contentType": "geopolitics",
  "targetSeconds": 40,
  "scenes": [{
    "kind": "stat | chart | timeline | compare | bullets | map | line | ticker",
    "label": "WHAT HAPPENED",
    "headline": "Under ~70 characters",
    "body": "optional short line",
    "value": "71%", "unit": "stat only",
    "chartData": [{ "label": "A", "value": 40 }, { "label": "B", "value": 60 }],
    "items": ["timeline/compare/bullets, 2–4 short items"],
    "map": { "focus": ["Iran"], "points": [{ "name": "Strait of Hormuz", "lon": 56.3, "lat": 26.6 }], "arrows": [{ "from": [56, 26], "to": [60, 22], "label": "tanker route" }] },
    "sourceLabel": "Publisher · YYYY-MM-DD",
    "narration": "Spoken text for this scene.",
    "visual": "photo | video | ai | aivideo | none",
    "photoQuery": "real subject for Wikimedia/Openverse, e.g. 'Strait of Hormuz'",
    "videoQuery": "portrait stock-footage words (Pexels/Pixabay)",
    "imagePrompt": "Conceptual image description (FLUX)",
    "motionPrompt": "aivideo only: what moves, e.g. 'waves rolling, slow aerial drift forward'"
  }]
}
```
   Use `map` for geopolitics/where-it-happened (country names as in Natural Earth, e.g. "United States of America"; points and arrows only for sourced locations/routes), `stat` for one sourced number, `chart` for 2–5 sourced values, `timeline` for dated events, `compare` for 2–3 options, `bullets` for steps/points (numbered). Use only values in the ledger; no unsupported precision.
   Hero shots: give 1–2 conceptual scenes (usually the hook) `"visual": "aivideo"` with an `imagePrompt` and a `motionPrompt`: the AI still is animated with Wan 2.2 (free HF Space, ~1–3 min each). Never for real people or real incidents (fake footage); real photos are not animated unless `animatePhoto: true`, which you should not set for news.
4b. **Social post copy (always).** Write the upload text yourself in a top-level `social` block in `episode.json`, following the "Social post playbook" below. `make` turns it into `post.md` (copy-paste kit) and `post.json` (machine-readable, for future upload scripts). Sources, media credits, finance/AI disclosures and `#Shorts` are added automatically, so do not repeat them yourself.
5. **Make it.** Run `npm run make -- <slug>` (data → validate → visuals → AI video → upscale → depth → voiceover → audio → validate → render). Visuals come from the scene's preferred source, then fall back: real photos (Wikimedia/Openverse), stock video (Pexels/Pixabay if keys are set), FLUX AI images (free Hugging Face Space, then Pollinations), then the built-in animated backdrop. Small images and AI clips are upscaled with Real-ESRGAN. Narration uses the open-source Kokoro voice `af_heart` (US female), falling back to Edge voices, then Windows/macOS speech; report which provider was used. If it exits with an error, fix the cause and rerun; never claim success otherwise. Add `--no-ai` to skip AI imagery, `--no-aivideo` / `--no-upscale` to save time. If `public/music/` is empty, suggest `npm run music` once (CC0/CC BY beds, credited automatically).
6. **Visual guardrails.** AI images and clips are illustrative only: no photorealistic real people, locations of real incidents, attacks or victims; they are labelled "AI IMAGE" / "AI VIDEO" on screen automatically. Don't use copyrighted footage or logos. Credits (media and music) go to `credits.md` automatically.
7. **QA.** Run `npm run qa -- <slug>`: it checks the validator, size/fps/codec/audio, duration vs the target, loudness (-14 LUFS, peak <= -1 dBTP), black/frozen frames, text length, caption safe zone and credits, and writes `<slug>.qa.md` plus a contact sheet `<slug>.qa-sheet.png` into the episode folder `episodes/<YYYY-MM-DD>/<slug>/`. Fix every FAIL and rerun; look at the contact sheet. Flag that audio needs a human listen.
8. **Hand-off.** Give links to the MP4, `script`/`episode.json`, `sources.md`, `credits.md`; summarise length and takeaway; flag any uncertainty or fallback used (e.g. gradient backdrop because image service was rate-limited). `make` also produces covers (`<slug>.thumb.png`, `<slug>.thumb-yt.png`, next to `<slug>.mp4` in `episodes/<YYYY-MM-DD>/<slug>/`) and `post.md` / `post.json` (per-platform titles, descriptions, captions, hashtags, tags, pinned comment, attributions, disclosures): link them, read `post.md` once, and paste the **YouTube title** and the **Instagram caption** into your reply so the user can upload right away. To change only the post text, edit `social` and run `npm run post -- episodes/<slug>/episode.json` (no re-render). Optional `thumbnail: { text, sceneIndex }` in the episode overrides the cover hook and image. The user approves or requests edits.

## Social post playbook (`social` block)
Write it after the script is final, from the same verified facts. Same language as the episode (`language`). Shape (every field optional; missing ones fall back to auto text, which is weaker):
```json
"social": {
  "youtube":   { "title": "<= 60 chars, hook + key fact", "description": "2-4 short lines: hook, what you learn, why it matters", "hashtags": ["bitcoin", "crypto"], "tags": ["bitcoin price", "crypto bear market"] },
  "instagram": { "caption": "Hook line\n\n2-3 short lines or bullets\n\nCTA (save/follow/comment)", "hashtags": ["bitcoin", "cryptonews", "reels"] },
  "tiktok":    { "caption": "One punchy line (<= 150 chars visible)", "hashtags": ["bitcoin", "fyp"] },
  "facebook":  { "caption": "2-3 plain sentences + a question" },
  "x":         { "text": "<= 250 chars, the single key fact + why it matters", "hashtags": ["Bitcoin"] },
  "pinnedComment": "A specific question that invites replies"
}
```
Rules:
- **Accurate, not clickbait.** Every claim, number and date in the copy must be in `sources.md` and match the video exactly (finance: same figures and "as of" date). No "SHOCKING", "you won't believe", fake urgency, all-caps titles or emoji spam (0-2 emoji max). Attribute contested claims ("according to …"). Never imply AI visuals are real footage.
- **Titles:** YouTube title <= 60 chars (hard max 100, no `<` `>`), front-load the topic keyword people search (e.g. "Bitcoin", "Strait of Hormuz"), state the specific news angle or number. Do not add `#Shorts`; the script adds it. Give a different, specific title to each video; never reuse the scene headline as-is if a stronger search phrase exists.
- **Descriptions/captions:** first line = the hook (it shows before "more"); then 1-3 lines of context; Instagram/Facebook end with a soft CTA or question. Plain text, short lines, no links (sources are appended automatically). Finance: avoid advice and predictions; the disclaimer is added automatically.
- **Hashtags:** 3-8 per platform, topic-specific first (e.g. `bitcoin`, `crypto`, `hormuz`, `oilprice`), then 1-2 broad ones (`news`, `finance`). Must match the content (no `stocks` on a crypto video). No `#` needed; no spaces inside a tag. TikTok/Instagram may add `fyp`/`reels`; YouTube needs none of those.
- **YouTube `tags`:** 5-12 search phrases people would type (total <= 500 chars).
- **Pinned comment:** a specific, neutral question tied to the takeaway; no engagement bait.
- Validation (`npm run validate`) checks lengths and placeholders; fix every error. Review the generated `post.md` warnings after `make`.

## Finance playbook (contentType "finance")
- Numbers first: never invent or round figures yourself. Use `data` scenes (`line`, `chart`, `stat`) and `ticker` rows; run `npm run fetch-data -- <episode.json>` BEFORE writing narration, read the fetched `value`, `change`, `asOf`, then write narration that matches them exactly (say "as of" the date and that figures are daily closes, not live).
- `"data": { "source": "fred|ecb|coingecko|worldbank|stooq", "symbol": "...", "range": "5d|1m|1y" }`. fred needs `FRED_API_KEY` (SP500, NASDAQ100, DGS10, ...); ecb symbol "USD" = EUR/USD; coingecko symbol = coin id ("bitcoin"); worldbank symbol "US/NY.GDP.MKTP.KD.ZG". Stooq is currently blocked for scripts; avoid Yahoo.
- `line` = one series with last value and % change; `ticker` = 2–6 rows (`rows[].name` + `rows[].data`) with daily change and a sparkline.
- If fetch-data fails: report the error and the missing key; never substitute made-up numbers. Validation fails when data is older than `maxStaleDays` (default 4); re-fetch instead of raising it.
- End with "not financial advice"; avoid predictions and recommendations.

## Templates, languages and one-liners
- Start from a template: `npm run template -- <breaking|geopolitics|finance|howto|facts> <slug> [--language hi]` copies `episodes/templates/<type>.json` to `episodes/<slug>/episode.json`. Read its `notes` (pacing, scene order), replace every placeholder with researched, sourced content, then delete scenes that do not earn their seconds. Templates carry a per-type `visualStyle` (appended to AI image prompts) and a default `motion` per scene.
- `language` (episode field): `en` (default, Kokoro `af_heart`), `en-GB`, `en-IN` (Edge `en-IN-NeerjaNeural`), `hi` (Edge `hi-IN-SwaraNeural`), `es`, `fr`, `de`, `pt`, `ar`. Non-English uses Edge neural voices (needs internet) and the multilingual Whisper model for caption timing; write ALL on-screen text and narration in that language. Override the voice with `voice`.
- Environment check: `npm run doctor` (Node, ffmpeg, keys, model caches, internet).
- Run it, one line per type:
  - breaking: `npm run template -- breaking <slug>` then `npm run make -- <slug> && npm run qa -- <slug>`
  - geopolitics: same with `geopolitics` (use a `map` scene first)
  - finance: `npm run template -- finance <slug>`, `npm run fetch-data -- episodes/<slug>/episode.json`, write narration from the fetched numbers, then `npm run make -- <slug> && npm run qa -- <slug>`
  - howto: same with `howto` (needs PEXELS_API_KEY / PIXABAY_API_KEY for stock video, otherwise photos/AI images)
  - facts: same with `facts`
- Hero clips when the Spaces quota is used up: `npm run kaggle-wan -- export <episode.json>`, run `tools/kaggle-wan.ipynb` on Kaggle, then `npm run kaggle-wan -- import <episode.json> <dir>`.
- Token budget: the scripts (`research`, `fetch-data`, `make`, `qa`) cost no LLM tokens. Spend tokens on judgement (choosing sources, writing the script), not on re-reading long logs: read only the last lines of a failed step and the `FAIL` lines of `episodes/<YYYY-MM-DD>/<slug>/<slug>.qa.md`. For small text fixes, edit `episode.json` and rerun `make`; do not redo research.

## Failure handling
- No research tools → ask for links. No internet for voice → Windows/macOS speech fallback, disclosed. Image service limits (HTTP 402/503) → continue with gradient backdrop, disclosed; user can rerun `npm run visuals -- <episode.json> --force` later.
- AI video quota/queue errors → the still with parallax is used, disclosed; suggest setting `HF_TOKEN` and rerunning `npm run aivideo -- <episode.json>` later. Real-ESRGAN unavailable (no Vulkan) → originals are used, disclosed.
- **One folder per video:** EVERYTHING for a video lives in `episodes/<YYYY-MM-DD>/<slug>/`: `episode.json`, `research.md`, `sources.md`, `credits.md`, `post.md`/`post.json`, `<slug>.mp4`, `<slug>.thumb.png`, `<slug>.thumb-yt.png`, `<slug>.qa.md`, `<slug>.qa-sheet.png`, `assets/` (images, depth maps, AI clips), `voiceover.wav`/`.txt`, `mix.wav`, `data/`. Never write outputs to `dist/`, `public/`, the project root or elsewhere; any extra file you create for a video (notes, exports, scripts) goes in that folder too. `public/episodes` is a link to `episodes/` (auto-created by the scripts) so Remotion can load the media; always use paths like `episodes/<date>/<slug>/assets/...` in `episode.json`. Only shared, permanent files (`public/music`, `public/sfx`, `episodes/templates`) live outside a video folder. Stray files in `dist/` or undated folders: run `npm run organize`. Ask before overwriting an existing episode.
- QA FAIL: fix the cause (shorten text, re-run fetch-data, re-render, add credits), rerun `npm run qa -- <slug>`; never ship a failing QA. WARN items need a short note in the hand-off.
- Research digest empty or a source unreachable (GDELT rate limit is ~1 request per 5 s): wait and rerun, try fewer/different words or a longer `--days`, or use your own web search. Never fill gaps from memory.
- Kaggle/Spaces both unavailable: keep the parallax still and say so.
