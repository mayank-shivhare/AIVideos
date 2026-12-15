# Cross-Platform Posting Plan — YouTube, Instagram, Facebook, Threads, TikTok, X

Status date: 2026-12-15. Owner: Mayank. Repo: `mayank-shivhare/AIVideos` (public).

## Goal

One command publishes a rendered episode (MP4 + `post.json` copy) to every connected
platform, with per-platform state in `<episode>/publish.json` so nothing posts twice.
Daily flow: `npm run make -- <slug> --publish`, or `npm run publish:pending` for a day's
rendered episodes. Preview with `--dry-run` before first real posts.

## Core principle

A browser login alone grants **no** automation access. Every platform needs its own
developer token in `.env` (git-ignored). No password storage, no browser-scraping
uploader (breakage + ban risk). Official APIs only.

## Architecture (already implemented, PLAN.md v3.12)

- `scripts/lib/publish.mjs` — uploaders: `youtube` (Shorts), `instagram` + `facebook`
  (Meta Graph), `threads` (container + poll + publish, `is_made_with_ai`), `tiktok`
  (creator_info → FILE_UPLOAD init → chunked PUT → status poll; unaudited = `SELF_ONLY`),
  `x` (v2 chunked media upload → `POST /2/tweets`, `made_with_ai`).
- `scripts/publish.mjs` — CLI: `--only`, `--privacy`, `--schedule`, `--dry-run`, `--force`;
  skips unconnected platforms naming the missing env vars.
- `scripts/make-post.mjs` — writes `post.md`/`post.json` incl. Threads (≤500 chars) and X (≤280).
- `scripts/auth-tiktok.mjs` (`npm run auth:tiktok`) — one-time Login Kit OAuth on
  `http://127.0.0.1:53683/callback`; writes `TIKTOK_ACCESS_TOKEN`/`TIKTOK_REFRESH_TOKEN` to `.env`.
- `scripts/auth-youtube.mjs` (`npm run auth:youtube`) — one-time Google OAuth → `.secrets/youtube.json`.
- `scripts/auth-threads.mjs` (`npm run auth:threads`, `-- --refresh`) and `scripts/auth-x.mjs`
  (`npm run auth:x`) — one-time OAuth logins → tokens in `.env` (added in pass 2, v3.14).
- Tests: `tests/publish-platforms.test.mjs` (mocked-fetch flows for Threads/TikTok/X + auth helpers),
  `tests/publish-thumbnail.test.mjs`. Full suite 23/23 passing after pass 2.

## Credentials (`.env`, never commit, never paste in chat)

| Platform | Variables | Token life / notes |
|---|---|---|
| YouTube Shorts | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | Refresh token stored; unaudited projects upload private until Google audits |
| Facebook Reels | `FACEBOOK_PAGE_ID`, `FACEBOOK_PAGE_TOKEN` | Meta **System User token** (below) |
| Instagram Reels | `INSTAGRAM_USER_ID`, `INSTAGRAM_TOKEN` | Same System User token; IG account must be **Creator/Business** linked to the FB Page |
| Threads | `THREADS_USER_ID`, `THREADS_TOKEN`, `PUBLIC_BASE_URL` | Own Threads OAuth flow (Meta System User tokens do **not** work); 60-day token, refresh before expiry; `PUBLIC_BASE_URL` must serve `episodes/` over HTTPS at publish time (Threads downloads the video) |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, then `TIKTOK_ACCESS_TOKEN`, `TIKTOK_REFRESH_TOKEN` (+ `TIKTOK_AUDITED=true` only after TikTok audit) | Access token 24 h, auto-refreshed by publisher; **unaudited = private-only posts** (`SELF_ONLY`, account must be private) |
| X | `X_ACCESS_TOKEN` (+ `X_REFRESH_TOKEN`, `X_CLIENT_ID`, `X_CLIENT_SECRET`) | OAuth 2.0 user token, 2 h, auto-refreshed; **pay-per-use $0.015/post** ($0.20 with URL) — the one paid API, optional |

## Meta System User token (Facebook + Instagram, free)

Own-business apps need Standard Access only — **no App Review**. Steps: Business Settings →
System Users → Add **Admin** → Assign assets (app full control, FB Page, IG account) →
Generate token (longest/no expiry) with `pages_show_list`, `pages_read_engagement`,
`pages_manage_posts`, `publish_video`, `instagram_basic`, `instagram_content_publish`,
`instagram_manage_comments` (not the WhatsApp `whatsapp_business_*` permissions).
Paste the same token into both `FACEBOOK_PAGE_TOKEN` and `INSTAGRAM_TOKEN`.
Complete **Page Publishing Authorization** if Meta prompts (else IG publishing is refused).

## TikTok setup sequence (current app: AutoPost1, Production draft)

Done:
- [x] Legal pages live on GitHub Pages: `https://mayank-shivhare.github.io/AIVideos/terms.html`
      and `privacy.html` (sources: `docs/terms.html`, `docs/privacy.html`, landing `docs/index.html`;
      repo `main`-adjacent branch `aivideos`, Pages source = branch `aivideos` + `/docs`)
- [x] URL prefix `https://mayank-shivhare.github.io/AIVideos/` verification file pushed
      (`docs/tiktok5wGc1Gb0Dsnx3AcLAG65VoX53WOJwetL.txt`, live 200) — **confirm Verify click succeeded**
- [x] App icon generated: `assets/autopost1-icon-1024.png` (1024×1024)
- [x] Products added: **Login Kit** + **Content Posting API**; **Direct Post toggle ON**
- [x] App review explanation drafted (779 chars, in PLAN/chat history) — mentions
      `video.publish` Direct Post; must match final scopes

Remaining (order matters — TikTok discards unsaved form state on tab switch/reload):
1. **Sandbox first**: Sandbox tab → Login Kit + Content Posting API, Direct Post ON,
   Desktop redirect URI `http://127.0.0.1:53683/callback`, add owner's TikTok as **target account**.
2. Put **sandbox** client key/secret in `.env` → `npm run auth:tiktok` (owner approves in browser)
   → `npm run publish -- <slug> --only tiktok` → **screen-record the whole flow** (`Cmd+Shift+5`, <50MB).
3. **Production form refill in one sitting, then Save and verify the "unsaved changes" banner is gone
   before switching tabs**: icon, Category `News`, description
   "Schedules and publishes our own original 60-second news explainers to the owner's TikTok account.",
   Terms/Privacy URLs (above), Platforms **Desktop** ✓, Web/Desktop URL
   `https://mayank-shivhare.github.io/AIVideos/`, Desktop redirect URI (above),
   scopes exactly `user.info.basic` + `video.publish` (remove `video.upload` if possible —
   it appears only when Direct Post was off; `video.publish` appears only after Direct Post toggle ON),
   paste review explanation, upload sandbox demo video.
4. Submit for review. After approval: replace `.env` keys with **Production** client key/secret,
   re-run `npm run auth:tiktok`, set `TIKTOK_AUDITED=true`, posts can go public.
   Until then posts are private — flip to public in TikTok manually if needed.

Note: TikTok's audit guidelines disfavor single-owner utility apps — Sandbox may be the
practical long-term path; Production review is for public posting.

## Browser control (Playwright MCP)

Added `.kilo/kilo.jsonc` (project-level):
```json
{ "mcp": { "playwright": { "type": "local",
  "command": ["npx", "-y", "@playwright/mcp@latest", "--browser", "chrome"], "enabled": true } } }
```
Activate by restarting Kilo / new session in this project (MCP loads at session start).
Playwright launches its **own** Chrome profile — the owner logs into TikTok himself in that
visible window (never share credentials in chat); agent then clicks/fills with screenshots.
OAuth approval and demo-video screen recording remain the owner's clicks.

## Verification checklist before first real posts

- [x] `npm run publish -- <slug> --dry-run` shows connected platforms correctly (re-verified 2026-12-15; also `npm run publish -- --status` with no episode, and `npm run doctor` now reports `publish:<platform>` rows)
- [ ] One test post per platform; confirm URLs in `publish.json` (blocked on owner credentials)
- [ ] TikTok: confirm private-post behavior understood; X: confirm credit balance ≥ $1 (blocked on owner)
- [ ] Threads: confirm `PUBLIC_BASE_URL` serves the MP4 at publish time (publisher now probes the URL and fails fast; human confirmation still pending)

## Implementation pass (2026-12-15, verified)

- [x] `.env` placeholders added for all TikTok/Threads/X keys (values empty, file git-ignored)
- [x] GitHub Pages verified live (HTTP 200): index, `terms.html`, `privacy.html`, TikTok signature file
- [x] Post kit regenerated for a rendered episode (`escaped-tiger-captured`): `post.json` now includes `threads`
- [x] `npm run publish -- <episode> --dry-run`: YouTube already-published detected; other platforms correctly report missing credentials
- [x] `npm test` 19/19 pass; `npm run typecheck` clean; `npm run doctor` OK (warnings only, optional keys)
- [x] Playwright MCP config committed (`.kilo/kilo.jsonc`) — activates on Kilo restart/new session

Blocked on owner (cannot be done by the agent): paste real credentials into `.env`; TikTok portal
Sandbox setup + target account + OAuth approval; Meta System User token generation; Threads/X/TikTok
token acquisition; demo-video screen recording; production-Secret swap after TikTok review approval.

## Implementation pass 2 (2026-12-15, PLAN.md v3.14)

- [x] `npm run auth:threads` — Threads OAuth (dialog -> code -> short-lived -> long-lived token;
      `-- --refresh` for the ~60-day refresh); needs `THREADS_APP_ID`/`THREADS_APP_SECRET` in `.env`
      (redirect `http://127.0.0.1:53684/callback`). Verified: exits 1 with guidance when unset.
- [x] `npm run auth:x` — X OAuth 2.0 + PKCE (redirect `http://127.0.0.1:53685/callback`);
      persists `X_ACCESS_TOKEN`/`X_REFRESH_TOKEN`. Verified: exits 1 with guidance when unset.
- [x] Threads preflight: outside-repo-root videos refused; `PUBLIC_BASE_URL` probed (range GET)
      before container creation so a bad tunnel/host fails in seconds, not after the poll timeout.
- [x] `npm run publish -- --status` — per-platform connected/missing + the auth command to run.
- [x] `doctor` loads `.env` (previously missed `.env`-only keys) and reports publish readiness.
- [x] `npm test` 23/23 pass (incl. mocked Threads/X auth flows + preflight tests); typecheck clean.

## Browser session notes (2026-12-15, TikTok portal via external Chrome+Playwright; stopped by owner to switch to Kilo's built-in Playwright browser)

Done on the portal (all still **unsaved** — Apply failed validation twice, so nothing persisted; Production form also empty):
- Logged in (owner, in browser). App found: **AutoPost1** (App ID `7719582908744042503`), Production = Draft; Sandbox `autopost` (`7719582078752344072`) exists. Manage apps URL is now `https://developers.tiktok.com/apps` (old `/portal/app/list` 404s). App page: `/app/7719582908744042503/pending`; Sandbox tab toggles to `/app/<id>/sandbox/<sandboxId>`.
- Sandbox: adding **Login Kit** first unlocks **Content Posting API** in Add products. Direct Post switch ON auto-includes scopes `user.info.basic`, `video.upload`, `video.publish`.
- Login Kit redirect: **Desktop** tab → turn on **Configure for Desktop** → type `http://127.0.0.1:53683/callback` → **Add a URI** (button enables after typing).
- "Add account" (Target users) opens a **Connect TikTok account** modal → Continue → TikTok login/authorize as `@dailynewsinbrief` (owner does this step in-browser). Do it **after** a successful Apply so a redirect can't drop unsaved form state.
- Known-good field values: icon `assets/autopost1-icon-1024.png` (upload worked); Category = `News` (custom dropdown, didn't select yet); Description (≤120): "Publishes our own original 60-second news explainers to the owner's TikTok account."; Terms `https://mayank-shivhare.github.io/AIVideos/terms.html`; Privacy `https://mayank-shivhare.github.io/AIVideos/privacy.html`; Platforms: check **Desktop** (then Web/Desktop URL field appears → `https://mayank-shivhare.github.io/AIVideos/`).
- Pitfalls: generic ancestor-based field finding typed into the App name box — fill fields by document order after their label (Description textarea, Terms/Privacy inputs are the 1st/2nd text inputs after App name). Unsaved changes are lost on reload/close and when switching Production/Sandbox tabs — do everything, then **Apply changes**, verify the unsaved banner is gone.
- Sandbox client key/secret are masked (•) on the page; reveal buttons exist in Production ("Show Client secret A") — in Sandbox, find the equivalent and copy values **directly into `.env`** (`TIKTOK_CLIENT_KEY`/`TIKTOK_CLIENT_SECRET`) without printing them in chat/logs. Then: `npm run auth:tiktok` (owner approves in browser) → `npm run publish -- <slug> --only tiktok` test (expect private `SELF_ONLY`) → screen-record the flow for the Production review demo.
- Production (after Sandbox works): refill in one sitting — icon, Category News, same description/URLs, Platforms Desktop+Web, Web/Desktop URL, Desktop redirect URI above, Login Kit + Content Posting API + Direct Post ON, scopes exactly `user.info.basic` + `video.publish`, review explanation (~779 chars drafted earlier), upload sandbox demo video → Submit for review. After approval set `TIKTOK_AUDITED=true` with Production keys.
- X remains untouched (no app/keys yet): Developer Console app, OAuth 2.0 scopes `tweet.read tweet.write media.write offline.access`, redirect `http://127.0.0.1:53685/callback`, prepaid credit ≥ $1, then `npm run auth:x`.

### Update — step10 (external Chrome run, owner stopped it to switch to Kilo built-in browser)

**Saved on the portal (Apply succeeded, unsaved banner gone):** Sandbox products Login Kit + Content Posting API; App icon uploaded; Category = News; Description filled (83/120, verified readback); Terms + Privacy URLs filled; Platforms Desktop checked; Web/Desktop URL filled.
**NOT done/saved:** Direct Post switch (evaluate found no switch after its label this run — re-toggle and verify green + `video.publish` in Scopes), Desktop redirect URI `http://127.0.0.1:53683/callback` (Desktop tab → Configure for Desktop → type → Add a URI), target account `@dailynewsinbrief` (Add account → Continue → owner TikTok login/authorize), sandbox credentials extraction into `.env`, `auth:tiktok`, test publish.
Working automation scripts + screenshots from that run are in `$TMPDIR/kilo/browser-test/` (`step10-configure3.mjs`, `step10-*.png/json`) — the doc-order TreeWalker field filling (`focusAfterText`) and readback verification worked; reuse those locator ideas with the built-in browser tools.

## Security rules

Tokens only in `.env`/`.secrets` (git-ignored); never in chat, commits, or screenshots.
System User token = full business access — revoke/regenerate if leaked.
