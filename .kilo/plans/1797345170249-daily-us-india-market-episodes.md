# Daily US & India Stock Market Episodes

## Goal
Add a daily-suggested pipeline that produces **two fully separate episodes per day** — "US Markets" and "India Markets" — each with real fetched numbers plus agent-written narrative explaining *why* the market moved (correlated news/events), following this repo's existing architecture: deterministic scripts fetch/validate/render, the Copilot agent (`.github/agents/news-infographic-producer.agent.md`) does research/judgment/narration.

## Confirmed decisions (from prior discussion — do not re-litigate)
- **No fallback substitution.** If a required data source fails (NSE, BSE, FRED, gold), the fetch for that scene/episode must hard-fail with a clear error. Never substitute a different market's number or an estimate.
- India sources, in order of confirmed viability:
  - **NSE** `https://www.nseindia.com/api/allIndices` — verified reachable, returns Nifty 50/Nifty Bank/etc. with `last`, `variation`, `percentChange`, `previousClose`, `oneWeekAgoVal`, `oneMonthAgoVal`, `oneYearAgoVal`. Requires cookie bootstrap + browser-like headers (plain requests get 403).
  - **BSE Sensex** `api.bseindia.com` — returned 403 in a headerless test; must be implemented with proper `Referer`/`User-Agent` headers and verified for real during implementation. If it still fails after that, Sensex becomes a hard failure (errors out), not silently dropped.
  - **Gold** `https://api.gold-api.com/price/XAU` — verified working, keyless, no headers, returns live USD/oz spot.
  - **USD/INR** — no new endpoint; derive from existing `ecb` source: `USD/INR = (EUR/INR) / (EUR/USD)`, both pulled via the existing `ecb` source handler.
  - **Gold in INR** — derived: `gold.price (USD/oz) × USD/INR × (1 / 31.1035)` → USD/gram → × USD/INR = INR/gram (and ×10 for INR/10g, the common Indian quoting convention).
- **US sources**: all via existing `fred` source (needs `FRED_API_KEY`, already added to `.env` — see fix below). Symbols: `SP500`, `NASDAQ100`, `DJIA`, `DGS10` (10Y yield).
- Both episodes must include a "what happened + why" narrative layer — not just numbers. This is agent work (research same-day drivers), not scripted.

## Step 0 — Fix `.env`
`.env` currently has `FRED=f6a4350ab894ca698b1de71b77d1fdc5`. Rename key to `FRED_API_KEY` (the name `scripts/fetch-data.mjs` actually reads at line ~129). Keep the same value.

## Step 1 — Extend `scripts/fetch-data.mjs`

Add to the `sources` map (same shape as existing entries: `request(spec, r) -> {url, ext, headers?}`, `parse(text, spec) -> {points, label, unit}`):

### 1a. `nse`
- Needs a stateful cookie bootstrap, which the current `sources` object shape (pure `request`/`parse`) doesn't support — add an optional `source.bootstrap()` hook invoked once per run (cache cookies in a module-level variable) before any `nse` `load()` call.
- Bootstrap: `GET https://www.nseindia.com/` with a realistic `User-Agent` (e.g. a current Chrome UA string) and `Accept: text/html`; capture `Set-Cookie` headers.
- Data request: `GET https://www.nseindia.com/api/allIndices` reusing those cookies, plus `Referer: https://www.nseindia.com/`, `Accept: application/json`.
- `spec.symbol` = NSE's `indexSymbol` field, e.g. `"NIFTY 50"`, `"NIFTY BANK"`.
- `parse`: `JSON.parse(text).data.find(d => d.indexSymbol === spec.symbol)`; if not found, throw (`Unknown NSE index "${spec.symbol}"`).
- Build a `points[]` series from the fields actually available (`oneMonthAgoVal`, `oneWeekAgoVal`, `previousDayVal`, `last`) tagged with their corresponding dates (`date30dAgo`, `oneWeekAgo`, `previousDay`, today) — this is a **sparse** 4-point series, not daily OHLC; document this limitation in a code comment and in the template's `notes`. For `range` request semantics, ignore `parseRange`'s `obs` slicing for `nse` (not enough points) — `load()` must special-case this (e.g. `src.fixedSeries === true` flag) to keep whatever points parse() returns, rather than slicing to `r.obs`.
- `label`: `row.index`. `unit`: `spec.unit ?? ""`.
- No caching bypass needed beyond the existing cache-on-success / cache-fallback-on-failure logic already in `load()` — reuse as-is, but cookies must not be cached to disk (bootstrap re-runs each process invocation).

### 1b. `bse`
- Implement with the equivalent BSE Sensex endpoint (research exact URL at implementation time — candidates to verify: `api.bseindia.com/BseIndiaAPI/api/getScripHeaderData/w?scripcode=1` or BSE's published indices endpoint) using `Referer: https://www.bseindia.com/`, a realistic `User-Agent`, `Accept: application/json`.
- If, after proper headers, BSE still returns 403/blocks scripted access: leave the source implemented but have it throw a clear, explicit error (`"BSE blocks scripted downloads; Sensex scene cannot be filled today."`) — this is the hard-fail path, consistent with the existing Stooq precedent in this same file. Do not substitute Nifty or any other number for Sensex.
- `parse`: extract the Sensex `last`/`variation`/`percentChange`/history fields equivalent to NSE's shape; same sparse-series handling as `nse`.

### 1c. `gold`
- `request`: `GET https://api.gold-api.com/price/XAU`, no headers needed.
- `parse`: `{ price, currency, updatedAt }` from the JSON; `points` = single current point `{ t: updatedAt.slice(0,10), v: price }` (no history endpoint available from this API) — flag in template `notes` that gold is a snapshot, not a trend line; use it only in `stat`/`ticker` scenes, not `line` scenes requiring multi-point history.
- `label`: `"Gold (XAU)"`, `unit`: `"USD/oz"`.

### 1d. Derived values (no new HTTP source key; computed in `load()` or a small helper after loading dependencies)
- Add a `derived` source type handled specially in `load()`:
  - `usdinr`: load `ecb` `EUR/INR` and `ecb` `EUR/USD`, compute `USD/INR = EURINR / EURUSD` per matching date; reuses existing `ecb` request/parse, so just two extra `load()` calls plus a merge-by-date step.
  - `gold_inr`: load `gold` (single point) and the derived `usdinr` (nearest/latest point), compute `INR per 10g = (goldUSDperOz / 31.1035) × usdinr × 10`.
- These need a small addition to the `load()` dispatch: if `spec.source === "derived"`, branch to a `derived[spec.symbol]` map of functions instead of the generic `sources` lookup. Each derived function internally calls `load()` recursively for its real dependencies, so caching/hard-fail behavior is inherited automatically (if `ecb` or `gold` fails, the derived calc throws too — no fallback).

### 1e. No-fallback enforcement
- Confirm (no code change expected, but verify) that `load()`'s existing `catch` → cache fallback → final throw path is preserved for all new sources: today's live fetch failing is allowed to fall back to **this episode's own prior cached response** (existing behavior, used for reproducible re-renders), but never to a *different source* or an invented number. This matches current repo behavior for Stooq/FRED/etc. — no new relaxation introduced.

## Step 2 — New templates

### `episodes/templates/finance-us.json`
- `contentType: "finance"`, `targetSeconds: 35`.
- Scenes: `line` S&P 500 (`fred` `SP500`, range `1m`), `line` Nasdaq 100 (`fred` `NASDAQ100`), `ticker` board (S&P, Nasdaq, Dow `DJIA`, 10Y yield `DGS10`), closing `bullets` scene with the standard "not financial advice" + "daily figures, not live" disclaimer (reuse existing finance.json pattern).
- `notes`: document FRED daily-close cadence, no FRED key = hard fail (clear message already thrown by existing `fred` source).

### `episodes/templates/finance-india.json`
- `contentType: "finance"`, `targetSeconds: 35`.
- Scenes: `stat`/`line` Nifty 50 (`nse` `NIFTY 50`), `stat` Sensex (`bse`), `ticker` board (Nifty, Sensex, USD/INR via `derived`/`usdinr`, Gold via `derived`/`gold_inr`), closing `bullets` disclaimer scene.
- `notes`: document the sparse-series/snapshot limitations (NSE 4-point series, gold is a single snapshot, Sensex may hard-fail if BSE blocks access) so the agent knows not to over-promise a smooth line chart and to flag gaps to the user when they occur.

## Step 3 — `scripts/suggest-finance.mjs` (new, pure code, mirrors `trending.mjs`'s role)
- No args (or optional `--date YYYY-MM-DD`, default today).
- For each of `us` and `india`: instantiate the right template into a temp/staged episode object in memory (do not write files yet), run the same fetch logic as `fetch-data.mjs` (import/reuse its `load()`/sources — refactor fetch-data.mjs to export `load` and the `sources`/`derived` maps if not already structured for reuse, or shell out to it with a disposable staged file and read exit code/output).
- Write status to `episodes/<date>/_scout/finance-us.md` and `episodes/<date>/_scout/finance-india.md`: `READY` with each scene's fetched headline number, or `BLOCKED: <reason>` per failed source — no partial silent omission, every configured scene's status must be listed.
- Script does not write narration, pick a slug, or make editorial judgments — purely a readiness/status report for the agent to read, same division of labor as `trending.mjs`.
- Add npm script: `"suggest-finance": "node scripts/suggest-finance.mjs"`.

## Step 4 — Agent file update (`.github/agents/news-infographic-producer.agent.md`)
Add a new workflow section, e.g. "Daily markets (US & India)":
1. Run `npm run suggest-finance`; read both status files.
2. Present both to the user via ask-questions (READY/BLOCKED, one-line reasons) — never auto-publish; user picks which of the two (or both) to proceed with today.
3. For each approved market **separately**:
   - `npm run template -- finance-us <slug>` / `finance-india <slug>` (date-based slug, e.g. `market-us-2026-12-15`).
   - `npm run fetch-data -- episodes/<slug>/episode.json` (real numbers first, per existing finance playbook rule).
   - Research same-day drivers for that specific market (Fed/RBI decisions, earnings, crude oil, FII/DII flows, US-India cross-correlation if genuinely relevant) using existing research tools; write narration connecting each fetched number to its real, sourced cause — no invented causation.
   - Fill `social` block per existing playbook (separate titles/hashtags per market — never reuse US copy for India or vice versa).
   - `npm run make -- <slug>` through to QA/review, same as any other episode.
4. Note explicitly in the agent file: if `suggest-finance` reports `BLOCKED` for Sensex/NSE/gold, the agent must say so in the hand-off and must not invent or approximate the missing number — matches the "no fallback" rule end-to-end from data to final video.

## Validation
- `npm run typecheck` after any `src/types.ts` scene/schema changes (none expected — reusing `line`/`stat`/`ticker`/`bullets` kinds).
- Manually run `node scripts/fetch-data.mjs episodes/templates/finance-us.json` (copy to a scratch episode first) and confirm real FRED numbers populate.
- Manually run equivalent for `finance-india.json`; confirm NSE cookie bootstrap succeeds and Nifty populates; confirm gold/derived USD-INR populate; confirm BSE either succeeds or fails loudly (not silently).
- Run `npm run suggest-finance` and inspect the two generated status files for correct READY/BLOCKED per scene.
- Run `npm run test` (existing `tests/*.test.mjs`) to ensure no regression in `fetch-data.mjs` parsing logic if tests touch it.
- End-to-end: produce one real `market-us-<date>` and one `market-india-<date>` episode through `npm run make`, confirm two independent MP4s, independent `social`/post.md, and that India's episode correctly surfaces any BSE/gold hard-failures rather than masking them.

## Open risk to flag post-implementation
- BSE endpoint behavior is unverified beyond a single 403 test without headers; implementation must do real header/cookie experimentation against BSE before relying on it, and should be prepared for Sensex to remain a documented hard-failure scene if BSE cannot be made to work reliably even with proper headers.
