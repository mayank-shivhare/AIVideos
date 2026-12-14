# Free-only improvement plan

## Goal
Improve reliability, maintainability, and resilience of the AI video pipeline without paid services.

## Scope
- Keep all current features and free-source fallbacks.
- No paid APIs, hosted infra, or proprietary tools.
- Focus on robustness, tests, config safety, and offline capability.

## Tasks
1. Secrets/config
   - Remove committed `.secrets/youtube.json`; document env-only credentials.
   - Add `.env.example` with all optional keys and defaults.
   - Validate env in `doctor.mjs`; fail only required items.
2. Reliability
   - Add retry/backoff + caching for Hugging Face, Pexels/Pixabay, Wikimedia, Openverse.
   - Persist intermediate artifacts (visuals, voices) to skip reruns.
   - Make external failures non-fatal with clear fallback logging.
3. Offline fallbacks
   - Prefer cached models; provide local TTS fallback chain already present.
   - Cache remote images/videos under episode `assets/` with content hashes.
   - Allow `--offline` to skip network-dependent sources.
4. Testing
   - Add unit tests for episode validation, path/date resolution, and CLI flags.
   - Add smoke tests for `render:sample` and `doctor`.
   - Add lint + typecheck to CI (GitHub Actions, free tier).
5. Observability
   - Structured logs per step with timings and error classification.
   - Write `run.json` summary per episode (steps, durations, failures).
6. Maintenance
   - Pin dependency versions; add lockfile checks.
   - Split large scripts into `lib/` modules.
   - Add contribution guide and troubleshooting docs.

## Risks
- Free service quotas change; keep fallback chains.
- Offline mode reduces visual variety.
- Tests may be slow; run smoke tests only on PR.

## Validation
- `npm run typecheck`
- `npm run doctor`
- `npm run render:sample`
- Add and run tests via `npm test` (new script).

## Open questions
- Preferred test framework (Node test runner vs Vitest)?
- Should CI run full render or only smoke render?
