# Hooky

Chrome MV3 extension (Chrome 127+, vanilla ESM JS/HTML/CSS, no backend) for sending webhook templates via popup, context menu, and Quick Send.
Docs: [README](README.md) · [Contract](docs/01-extension-contract.md) · [TESTING](TESTING.md) · [PRIVACY](PRIVACY.md) · [Materials](materials/README.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Dev: load unpacked at `chrome://extensions/` and reload after edits; `bun run build` writes `dist/hooky-<version>.zip` without publishing.
- Tooling: Bun 1.5 native (`bun run check` = `bun fmt --check` + `bun lint --max-warnings=0` + `bun check`, `bun run test:coverage` = `bun test --coverage` with `jsdom` preload in [tests/dom-preload.js](tests/dom-preload.js)); hooks live in `.githooks/` (`core.hooksPath=.githooks`).
- E2E (`bun run test:e2e`): needs Chrome 137+ (`bunx puppeteer browsers install chrome` or `PUPPETEER_EXECUTABLE_PATH`); specs live in `tests/e2e/*.cjs`.
- `bun run materials` (Python) regenerates campaign assets for material changes only; validate with `bun run materials:check`.

## Invariants

- `manifest.json` `version` is authoritative; sync `package.json` and display runtime `chrome.runtime.getManifest().version`.
- Store templates under `chrome.storage.local` key `hooky`; optional fields preserve legacy HTTP behavior ([Contract](docs/01-extension-contract.md)).
- Resolve each send once (shared UUID across headers/body); captured variables stay literal; never claim auto-retry or server idempotency.
- GET/DELETE use query params; POST/PUT/PATCH use JSON; custom headers reject redirects and stay masked; keep 20s timeout and 8 KiB / 3s receipt caps.
- Session storage keeps summaries/fingerprints only (never raw bodies/credentials); repeat captures stay in worker memory for <= 60s.
- Extract page context on demand via `activeTab`/`executeScript`; collect `{{page.text}}` only when referenced; popup-only send/inspect.
- Preserve ten i18n locales, pure native minimal Basalt v3.8.0 CSS/JS styling (zero `@nocoo/basalt` dependency), compact controls, and Quick Send `default_popup`/`onClicked` icon behavior.
- Keep [materials](materials/README.md) originals; set DOM fixtures before importing popup/options (`vi.resetModules()`); E2E handles CORS `OPTIONS`.
- Releases require authorization: sync versions/`CHANGELOG.md`, verify, build ZIP, tag/GitHub Release, and upload manually to Chrome Web Store.

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml)); no automated CD workflow.

- `L2 Runtime`, `L3 Integration`, `P1 Package`: `N/A` (Chrome MV3 ZIP); store upload and live toolbar/CDN checks are `manual` ([TESTING](TESTING.md)).
- `L1 Unit` enforces aggregate LCOV >= 90% lines / >= 90% functions with 0 unimported files via `base-ci` `bun-test` (`source-globs: "src/**/*.js"`, excl. `src/options/**`, `src/popup/**`, L4-covered); Bun LCOV omits `BRF/BRH` branch totals and `bun lint` enforces `no-focused-tests`/`no-disabled-tests` (empty runs exit 1 natively).
- Lint gaps vs Biome: `bun lint` has no `css/*`, `html/*`, `performance/noDelete`, or `security/noSecrets` (covered by G1 `gitleaks`); `bun fmt` ignores `**/*.html` to avoid exploding compact SVG markup in `popup.html`/`options.html`.
