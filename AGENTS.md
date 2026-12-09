# Hooky

Chrome MV3 extension (Chrome 127+, vanilla ESM JS/HTML/CSS, no backend) for sending webhook templates via popup, context menu, and Quick Send.
Docs: [README](README.md) · [Contract](docs/01-extension-contract.md) · [TESTING](TESTING.md) · [PRIVACY](PRIVACY.md) · [Materials](materials/README.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Dev: load unpacked at `chrome://extensions/` and reload after edits; `bun run build` writes `dist/hooky-<version>.zip` without publishing.
- E2E (`bun run test:e2e`): needs Chrome 137+ (`bunx puppeteer browsers install chrome` or `PUPPETEER_EXECUTABLE_PATH`); specs live in `tests/e2e/*.cjs`.
- `bun run materials` (Python) regenerates campaign assets for material changes only; validate with `bun run materials:check`.

## Invariants

- `manifest.json` `version` is authoritative; sync `package.json` and display runtime `chrome.runtime.getManifest().version`.
- Store templates under `chrome.storage.local` key `hooky`; optional fields preserve legacy HTTP behavior ([Contract](docs/01-extension-contract.md)).
- Resolve each send once (shared UUID across headers/body); captured variables stay literal; never claim auto-retry or server idempotency.
- GET/DELETE use query params; POST/PUT/PATCH use JSON; custom headers reject redirects and stay masked; keep 20s timeout and 8 KiB / 3s receipt caps.
- Session storage keeps summaries/fingerprints only (never raw bodies/credentials); repeat captures stay in worker memory for <= 60s.
- Extract page context on demand via `activeTab`/`executeScript`; collect `{{page.text}}` only when referenced; popup-only send/inspect.
- Preserve ten i18n locales, wisteria theme CSS vars, compact controls, and Quick Send `default_popup`/`onClicked` icon behavior.
- Keep [materials](materials/README.md) originals; set DOM fixtures before importing popup/options (`vi.resetModules()`); E2E handles CORS `OPTIONS`.
- Releases require authorization: sync versions/`CHANGELOG.md`, verify, build ZIP, tag/GitHub Release, and upload manually to Chrome Web Store.

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml)); no automated CD workflow.

- `L2 Runtime`, `L3 Integration`, `P1 Package`: `N/A` (Chrome MV3 ZIP); store upload and live toolbar/CDN checks are `manual` ([TESTING](TESTING.md)).
- `L1 Unit` enforces 90/90/90/85% on `src/**/*.js` (excl. `src/popup/**`, `src/options/**`, L4-covered) and rejects `.only`/`.skip`/empty runs.
