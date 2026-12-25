# Hooky v2.4.1 testing

The v2.4.1 package is the current runtime package. Chrome Web Store submission and approval remain manual. [2.1.0 upload materials](materials/2.1.0/README.md) are historical, not v2.4.1 screenshots or acceptance evidence. This release prepares the runtime ZIP without regenerating that campaign; `materials:check` requires a separately generated versioned materials set. Historical 2.0.0 and 2.1.0 design and submission materials remain in `materials/`.

## Automated checks

```sh
bun install --frozen-lockfile
bun run check
bun run test:coverage
bun run test:l1-gate
bun run build
bun run test:e2e
```

L1 coverage enforces aggregate `>= 90%` lines and `>= 90%` functions across `src/**/*.js` (excluding `src/options/**` and `src/popup/**`, covered by L4 Chrome E2E) via Bun 1.5 native `bun test --coverage` and `base-ci` `bun-test` with 0 unimported source files. `bun lint` enforces `bun:test/no-focused-tests` and `bun:test/no-disabled-tests` with `--max-warnings=0`, and Bun exits non-zero on empty test runs natively. Unit tests cover all five HTTP methods, template/literal separation, own-property variable/rule isolation, shared UUIDs, concurrent requests, worker recovery, header validation and redaction, bounded response streams (including exact 8 KiB EOF), typed business conditions, duplicate protection, notification permission binding/denial/revocation, transient capture expiry, theme boot, and isolated closed-shadow page feedback.

Page-text tests cover opt-in detection in parameters and headers, absent/restricted body fallback, long literal captures, and popup template switching while extraction is pending. The Chrome suite verifies settings insertion, native-popup preview and POST, context-menu and Quick Send delivery, below-fold text, hidden/script exclusion, and session-summary privacy using a synthetic long page.

The Chrome suite launches a separate headless browser and a local receiver. It tests real extension messaging, requests and headers, session storage, page injection, and the production context-menu/Quick Send handlers. It copies runtime files to a temporary extension and adds a static worker driver there; no test entry points are packaged in Hooky. Use `EXTENSION_PATH` to test an unpacked build. Screenshots are written to `dist/verification/`.

## Local package and manual acceptance

`bun run build` creates `dist/hooky-2.4.1.zip`. Unzip it, then use **Load unpacked** in a separate Chrome profile. A build clears `dist/`, so run browser checks after building if you want to keep verification screenshots.

The following checks require a person using Chrome's toolbar, menus, permission prompts and OS notification settings. They are not recorded as accepted by the automated suite:

- [ ] Start with existing 2.0 templates/rules. Verify that headers, response reading, completed duplicate protection and desktop notifications remain off unless configured.
- [ ] Add `text = {{page.text}}` to a POST template. Review the full-text privacy hint and popup preview, switch between URL-only and full-text templates, and verify navigation/body/footer text reaches your test receiver without truncation or recursive variable expansion. Check a restricted page returns empty text and no new permission prompt appears.
- [ ] Select text, use right-click → Hooky → a template, and deliberately miss the toast. Verify the persistent badge and **Latest send** entry make the outcome available without another request. Try both an ordinary webpage and a restricted Chrome page.
- [ ] Exercise the actual toolbar Quick Send gesture, then use **Preview send** and **Latest send** without triggering its rule.
- [ ] Configure notifications for errors only, then all results. Accept and deny permission, revoke it, and restore it from the explicit settings button. Check actual OS delivery with and without Do Not Disturb. Notifications must contain no captured content, credentials or receipt text.
- [ ] Paste multiline text into a parameter using the browser's standard paste command. Verify no permission prompt or automatic send, and exact whitespace, newlines, and literal variables in the sent request.
- [ ] Enable duplicate protection for one webhook. Repeat a capture, inspect the earlier result and masked preview, then choose **Send anyway**. The new request must use a new UUID. After the worker stops or the capture expires, the panel must ask for a fresh capture instead of substituting the current page.
- [ ] Inspect light/dark themes, keyboard focus, and long translated labels in the settings and result panel.
- [ ] Switch settings navigation groups. Expansion should animate, nested items should be visually distinct, and collapsed items must be skipped by keyboard focus. Reduced-motion mode should remove the transitions.
- [ ] Save a webhook, rule, theme, or notification preference. Success should appear in a visible card for eight seconds; a failed save should remain visible until dismissed or edited. New edits should clear the earlier success notice.
- [ ] Check single-line and multiline parameter rows, masked headers, checkboxes, and narrow settings windows. Keys, values, and remove controls should align without clipping the text or causing horizontal page scrolling.
- [ ] In the popup, check the compact template/parameter editor and collapsed request preview. Send, its busy state, and the persistent result must remain visible while long captures scroll independently. Verify result/receipt disclosures, failure feedback, explicit repeats, light/dark themes, keyboard focus, and reduced motion. The browser suite exercises a 380px-wide, at-most-480px-high layout with synthetic data, including native action popups opened through `OPEN_PANEL` without viewport emulation (empty, two-parameter and long-capture cases). Actual toolbar gesture and OS placement remain manual checks.
- [ ] Check the three-part popup: a compact logo/name/version/settings header, independently scrolling content, and a footer containing the active button and send result. With no templates, retain the brand and setup action without blank feedback space. Loading failures show a distinct recovery task; retry must not send requests or modify templates. Options, popup and injected feedback use canonical Basalt `rem` typography tiers (11px/12px/13px/14px/15px/18px/24px at 16px root; never below 11px). Explicit body sizing overrides Chrome's injected 75% extension-page font while respecting OS/browser text scaling; name, URL and method labels match their input values at 14px. Existing session results remain accessible. Verify the active Chrome locale (`<html lang>`), pre-send validation, inline form validation (including expanding collapsed Advanced details), native delete confirmation dialog, amber accepted/unconfirmed results, authorization guidance, Forced Colors Mode, and the single explicit repeat action.
- [ ] Every action includes a Lucide icon, including setup, retry, edit, repeat, save, delete, cancel, reorder, rule test and variable insertion. Buttons use sentence-case labels (uppercase reserved for compact eyebrow/section headers), while variable buttons preserve literal case. Translation updates must preserve icons. Check long translated labels and narrow settings layouts. E2E inspects computed font sizes, including hidden panels and the closed page-feedback shadow root, rather than relying on stylesheet literals.
- [ ] Opening a fresh popup or **Preview send** must not show a previous result or a held duplicate capture. Only this popup's sends populate its footer; unrelated session writes must not replace it. **Latest send**, notification clicks and page-feedback viewing explicitly open `?view=last`, preserving access to session results without automatically sending again.

Popup, options and page-feedback icons inline complete selected Lucide SVGs,
sourced from lucide-icons/lucide revision
`500620a2e8123f8d1db191538886dc0c223f69a9`. Geometry and the 2px stroke match the
upstream originals in `tests/fixtures/lucide/`; status variants use separate
SVGs. The license ships in `src/icons/LUCIDE-LICENSE`. No icon package or
animation dependency is loaded, and fixtures are excluded from the ZIP.

HTTP response headers have a 20-second deadline; opted-in receipt reading then has its own 3-second budget. HTTP 2xx is evidence of a successful HTTP response. A configured business condition means only what the receiver promises. A lost response leaves the result unconfirmed; Hooky does not retry automatically. Durable storage and end-to-end idempotency still need receiver support.
