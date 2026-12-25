# Chrome Web Store Listing — Hooky

Release target: **v2.4.1** · Store URL: https://chromewebstore.google.com/detail/hooky/almccnkbhfhckimediabjimflnbfbeeo

## Listing Copy

- **Name**: Hooky
- **Short description** (128 / 132 chars):
  `Send page context to webhooks with clear feedback, reusable templates, and optional headers and receipts. A product of hexly.ai.`
- **Category**: Productivity
- **Languages**: `en`, `zh_CN`, `zh_TW`, `ja`, `ko`, `fr`, `de`, `es`, `pt_BR`, `ru`

Full description, release notes, single-purpose summary, permission justifications, and data disclosure text are maintained in [materials/source/copy.json](materials/source/copy.json).

## Single Purpose Statement

Send user-configured webhook requests with current page context or explicitly entered text, using reusable templates and optional click-triggered matching rules, and display clear send feedback.

## Permission Justifications

| Permission | Justification |
| --- | --- |
| `activeTab` | Reads the active tab's URL, title, selection, description, Open Graph metadata (`og:title`, `og:description`, `og:image`), and opt-in full-page text (`{{page.text}}`) only after a direct user gesture (toolbar click, popup open, or context menu click). |
| `scripting` | Injects an on-demand page-context reader and an isolated generic send-status card after a user-triggered send. No persistent content script runs on navigation. |
| `storage` | Stores user-configured templates, custom headers, quick-send rules, theme, and notification preferences in `chrome.storage.local`, and transient session send summaries, opted-in bounded receipts, and duplicate fingerprints in `chrome.storage.session`. |
| `contextMenus` | Lists configured templates in the page context menu and provides view-only **Preview send** and **Latest send** entries on the toolbar icon and page menu. |
| `notifications` (optional) | Off by default. Requested only when the user enables desktop notifications in Settings. Displays only the template name and generic status, never captured text, credentials, or receipts. |
| `http://*/*`, `https://*/*` (host permissions) | Sends requests directly from the browser to arbitrary HTTP/HTTPS webhook endpoints configured by the user, including server-to-server receivers without browser CORS headers. Domains cannot be known ahead of time; Hooky never crawls tabs or contacts unrelated hosts. |

## Data Usage Disclosure (9 Chrome Web Store Categories)

Hooky's publisher collects **none** of the categories below (no telemetry, no relay, no accounts, no publisher servers). Requests go directly from the user's browser to user-configured endpoints.

| Category | Collected by publisher | Local / user-directed handling |
| --- | --- | --- |
| Personally identifiable information | No | Not collected; user-authored template values stay in local storage and are sent only to user-configured endpoints. |
| Health information | No | Not collected. |
| Financial and payment information | No | Not collected. |
| Authentication information | No | Optional custom request headers (e.g. `Authorization`, `X-API-Key`) stay in `chrome.storage.local`, stay masked in previews, refuse redirects, and are sent only to the configured webhook endpoint. |
| Personal communications | No | Not collected. |
| Location | No | Not collected. |
| Web history | No | Hooky does not record browsing history. The active tab's URL and title are read on demand only when the user triggers a send or opens the popup. |
| User activity | No | No analytics or behavioral tracking. |
| Website content | No | Page URL, title, selection, meta description, Open Graph title/description/image, and opt-in rendered text (`{{page.text}}` only when referenced by the selected template) are read on demand and sent only when the user triggers a send. |

## Compliance Certifications

- [x] **I do not sell or transfer user data to third parties, outside of the approved use cases.** (Requests are transmitted directly to the webhook URLs explicitly configured and triggered by the user; no publisher server or third-party broker exists.)
- [x] **I do not use or transfer user data for purposes that are unrelated to the item's single purpose.**
- [x] **I do not use or transfer user data to determine creditworthiness or for lending purposes.**

## Privacy Policy & Support

- Privacy Policy: https://github.com/nocoo/hooky/blob/main/PRIVACY.md
- Support & Issues: https://github.com/nocoo/hooky/issues
- Note for CWS Developer Dashboard: keep the store account's verified publisher contact email synchronized in the Chrome Web Store Developer Dashboard before submitting.
