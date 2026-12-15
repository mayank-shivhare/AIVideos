# Plan: Clear, high-quality Shorts/Reels cover photos (no bullet points)

## Diagnosis (verified in code + live files)

- The generated covers are already sharp: `episodes/2026-12-15/us-india-trade-deal/*.thumb.png` (1080×1920) renders a clean photo + hook text, no bullet points. The blurry covers in the screenshot are **auto-picked mid-video frames** (scene headlines + numbered points), not our thumbnails.
- Root cause 1 — timing: `scripts/lib/publish.mjs:95-102` calls `thumbnails.set` immediately after the upload PUT. Per YouTube's Nov 2026 API revision, a Short's custom thumbnail is only applied if set **after** `processingDetails.processingStatus === "succeeded"`; set earlier it is accepted (HTTP 200) but silently dropped.
- Root cause 2 — wrong file: `scripts/publish.mjs:85` sends the landscape `<slug>.thumb-yt.png` (1280×720) to YouTube for a vertical Short. Shorts thumbnails are 9:16 (recommended 2160×3840, min height 640).
- Assumption on wording: "we do not need to show points" → the cover must be the clean generated thumbnail (photo + hook + stat), never a video frame with the scene's bullet list.

## Goal

Every published Short shows the sharp portrait `.thumb.png`-style cover (no points, no scene UI), uploaded at high resolution, and the already-published Shorts get fixed in place without re-uploading the videos.

## Tasks

1. **Wait for processing before setting the thumbnail** — `scripts/lib/publish.mjs` (YouTube `upload()`):
   - After the resumable PUT, poll `GET youtube/v3/videos?part=processingDetails&id=<id>` every ~15 s until `processingStatus === "succeeded"` (timeout ~10 min; on timeout/failure, keep current non-fatal behaviour: record a note, never fail the publish).
   - Only then `POST thumbnails/set?videoId=<id>` with the portrait PNG.
   - Verify afterwards via `videos.list?part=snippet`: confirm `snippet.thumbnails.shortsAspectRatio` is present; if absent, add a `notes` entry saying so (don't silently claim success).
   - Return the notes to the caller and persist them in `publish.json` state (today `scripts/publish.mjs:92` drops `r.notes`).

2. **Send the portrait cover, at high resolution**:
   - `scripts/publish.mjs:85`: pass `.thumb.png` (portrait) instead of `.thumb-yt.png` as the YouTube thumbnail.
   - Add a new `ThumbnailShorts` composition in `src/root.tsx` at **2160×3840** (YouTube-recommended Shorts size); `scripts/make-thumbnail.mjs` also writes `<slug>.thumb-shorts.png`. Keep existing 1080×1920 `.thumb.png` and 1280×720 `.thumb-yt.png` outputs unchanged (manual/IG use).
   - `src/thumbnail.tsx`: all font sizes/paddings/widths are fixed px tuned for 1080 width — introduce `const s = width / 1080` from `useVideoConfig()` and scale every px value (hook size, pad, tag, stat, accent band, margins) so the 2160 render is layout-identical, just larger/sharper. It's a 1-frame still, so render cost stays trivial; confirm PNG stays well under YouTube's 50 MB limit.

3. **Backfill the already-published Shorts** (no re-upload):
   - Add `scripts/fix-thumbnails.mjs` + `npm run fix-thumbs -- [<date>|<slug>] [--dry-run]`: scan `episodes/*/publish.json` for `youtube.id`, regenerate `<slug>.thumb-shorts.png` if missing (`scripts/make-thumbnail.mjs <episode.json>`), call `thumbnails.set` with it (videos are long past processing), verify `shortsAspectRatio` as in task 1, and stamp `thumbFixedAt` + notes into each `publish.json`.
   - Run it for the 2026-12-14/15 episodes in the screenshot (e.g. `us-india-trade-deal` → `xmev7cedUEI`).

4. **Tests / validation**:
   - `npm run typecheck`, `npm test`.
   - Regenerate sample + one real episode's thumbnails; assert dimensions with ffprobe/`file` (2160×3840, 1080×1920, 1280×720) and visually compare 2160 vs 1080 layout (text not half-size, nothing clipped).
   - `npm run publish -- <slug> --dry-run` still works; dry-run for `fix-thumbs` lists targets without calling the API.
   - Live check on one backfilled Short: `videos.list` shows `shortsAspectRatio`, then confirm the channel Shorts grid shows the clean cover (allow a few minutes for propagation).

5. **Docs**: one-line updates in `README.md` (covers/publishing) and `PLAN.md` changelog noting the processing-wait + portrait high-res cover fix.

## Out of scope

- Instagram/Facebook Reel covers (current Graph API uploaders don't set a custom cover; would need `thumbnail_offset_ms`/cover support — separate task).
- Any change to video content, frame 0, or re-rendering/re-uploading existing MP4s.
- AI upscaling of the cover photo: the 2160×3840 canvas sharpens text/rendering; photo detail stays source-limited (existing `scripts/upscale.mjs` still applies to scene media before render).

## Risks

- YouTube propagation lag: cover may take minutes to appear on the channel grid even after a verified `shortsAspectRatio` — the API check in task 1 is the source of truth, not the screenshot.
- Unaudited API project / unverified channel can restrict custom thumbnails; failures must surface in `publish.json` notes, not break publishing.
