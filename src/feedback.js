import { getUiLocale, t } from "./i18n.js";
import { loadStore } from "./store.js";

export const LAST_RESULT_KEY = "hookyLastResult";
export const PAGE_FEEDBACK_TIMEOUT = 1500;
const TAB_RESULT_PREFIX = "hookyResult:";
const POPUP_PATH = "src/popup/popup.html";
let writes = Promise.resolve();
let opening;

export function resultMessage(result) {
  let message;
  if (result.state === "sending") message = t("sending");
  else if (result.error) message = t(result.error);
  else if (result.state === "unknown") message = t("requestUnconfirmed");
  else if (result.business === "matched" && result.ok) message = t("businessConfirmed");
  else if (result.status === 202) message = t("requestAccepted");
  else message = t(result.ok ? "successStatus" : "failedStatus", [String(result.status)]);
  return result.duplicateToken ? `${t("duplicateSkipped")} ${message}` : message;
}

/** Viewing the panel never evaluates a Quick Send rule. */
export function openPanel({ showResult = false } = {}) {
  if (opening) return opening;
  const popup = POPUP_PATH + (showResult ? "?view=last" : "");
  opening = (async () => {
    try {
      await chrome.action.setPopup({ popup });
      try {
        await chrome.action.openPopup();
      } catch {
        await chrome.tabs.create({ url: chrome.runtime.getURL(popup) });
      } finally {
        await chrome.action.setPopup({ popup: "" });
      }
    } finally {
      opening = null;
    }
  })();
  return opening;
}

/**
 * Runs in the extension's isolated world. Only generic status reaches the page.
 * Must stay self-contained: serialized and injected via chrome.scripting.executeScript.
 */
export function showPageFeedback(
  result,
  message,
  labels,
  expectedUrl,
  locale = "en",
  theme = "system",
) {
  if (location.href !== expectedUrl || !document.documentElement) return false;

  const STATE_KEY = Symbol.for("hooky.pageFeedback");
  const SVG_NS = "http://www.w3.org/2000/svg";
  let state = globalThis[STATE_KEY];

  if (state?.mount?.isConnected) {
    if (state.startedAt > result.startedAt) return true;
    if (state.sendId === result.id && state.state !== "sending" && result.state === "sending") {
      return true;
    }
  } else {
    state = null;
  }

  const createLucide = (name, className, shapes) => {
    const svg = document.createElementNS(SVG_NS, "svg");
    if (className) svg.setAttribute("class", className);
    svg.setAttribute("data-lucide", name);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("xmlns", SVG_NS);
    svg.setAttribute("width", "24");
    svg.setAttribute("height", "24");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    for (const [tag, attrs] of shapes) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [attr, value] of Object.entries(attrs)) node.setAttribute(attr, value);
      svg.appendChild(node);
    }
    return svg;
  };

  if (!state) {
    const previousFocus =
      document.activeElement && document.activeElement !== document.body
        ? /** @type {HTMLElement} */ (document.activeElement)
        : null;
    const mount = document.createElement("div");
    mount.style.cssText =
      "position:fixed!important;inset:auto!important;inset-inline-end:20px!important;inset-block-end:20px!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:visible!important;z-index:2147483647!important;max-inline-size:calc(100vw - 40px)!important;";
    if (typeof mount.showPopover === "function") mount.popover = "manual";
    const root = mount.attachShadow({ mode: "closed" });

    const css = `
      :host{all:initial;color-scheme:light dark;--font-xs:11px;--font-sm:12px;--font-md:13px;--font-base:14px;--radius-sm:6px;--radius-md:8px;--radius-lg:12px;--corner-shape:round;--corner-scale:1;--bg:light-dark(#ffffff,#2a2a2a);--fg:light-dark(#1a1a1a,#ededed);--muted:light-dark(#666666,#a1a1a1);--border:light-dark(#e3e3e3,#303030);--ctrl-border:light-dark(#8a8a8a,#737373);--ctrl-bg:light-dark(#ffffff,#272727);--hover:light-dark(rgb(26 26 26 / 0.04),rgb(237 237 237 / 0.06));--primary:light-dark(#7447a3,#c49eed);--state:var(--primary);--state-tint:light-dark(color-mix(in oklab,#7447a3 10%,#ffffff),color-mix(in oklab,#c49eed 14%,#2a2a2a));--shadow:0 4px 12px -2px rgb(0 0 0 / 0.08),0 12px 28px -8px rgb(0 0 0 / 0.12);--shadow-ctrl:inset 0 1px 0 0 rgb(255 255 255 / 0.8),0 1px 2px 0 rgb(0 0 0 / 0.05);font-family:"Inter",system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;font-optical-sizing:auto;-webkit-font-smoothing:antialiased}
      @media (prefers-color-scheme:dark){:host(:not([data-theme="light"])){--shadow:inset 0 1px 0 0 rgb(255 255 255 / 0.06),0 4px 12px -2px rgb(0 0 0 / 0.4),0 16px 32px -8px rgb(0 0 0 / 0.5);--shadow-ctrl:inset 0 1px 0 0 rgb(255 255 255 / 0.05),0 1px 2px 0 rgb(0 0 0 / 0.32)}}
      :host([data-theme="light"]){color-scheme:light}
      :host([data-theme="dark"]){color-scheme:dark;--shadow:inset 0 1px 0 0 rgb(255 255 255 / 0.06),0 4px 12px -2px rgb(0 0 0 / 0.4),0 16px 32px -8px rgb(0 0 0 / 0.5);--shadow-ctrl:inset 0 1px 0 0 rgb(255 255 255 / 0.05),0 1px 2px 0 rgb(0 0 0 / 0.32)}
      @supports (corner-shape:superellipse(1.6)){:host{--corner-shape:superellipse(1.6);--corner-scale:1.35}}
      *{box-sizing:border-box}
      .sr-only{position:absolute;inline-size:1px;block-size:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
      section{position:relative;display:grid;grid-template-columns:32px minmax(0,1fr);align-items:start;gap:12px;inline-size:360px;max-inline-size:calc(100vw - 40px);max-block-size:calc(100dvh - 40px);overflow:auto;overscroll-behavior:contain;padding:16px;font-size:var(--font-md);line-height:1.45;background:var(--bg);color:var(--fg);border:1px solid var(--border);border-radius:calc(var(--radius-lg) * var(--corner-scale));corner-shape:var(--corner-shape);box-shadow:var(--shadow);overflow-wrap:anywhere}
      section[data-state="success"]{--state:light-dark(#197149,#6ad19d);--state-tint:light-dark(#e6f9ef,#1b3226)}
      section[data-state="failed"]{--state:light-dark(#ae1e1e,#eb7a7a);--state-tint:light-dark(#fdecec,#391818)}
      section[data-state="unknown"]{--state:light-dark(#9e5319,#efb36b);--state-tint:light-dark(#fdf3e3,#372819)}
      .state-icon{display:grid;place-items:center;inline-size:32px;block-size:32px;border-radius:999px;background:var(--state-tint);color:var(--state);flex-shrink:0}
      svg{inline-size:16px;block-size:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
      .state-icon svg{display:none;inline-size:18px;block-size:18px}
      [data-state="success"] .check,[data-state="failed"] .cross,[data-state="unknown"] .warning,[data-state="sending"] .spinner{display:block}
      .body{min-inline-size:0}
      .feedback-copy{display:block}
      small{display:block;color:var(--muted);font-size:var(--font-xs);font-weight:600;letter-spacing:.06em;line-height:1.45;text-transform:uppercase}
      strong{display:block;padding-inline-end:28px;margin-block:2px 4px;font-size:var(--font-base);font-weight:600;line-height:1.4;text-wrap:balance}
      p{margin:0 0 12px;color:var(--muted);font-size:var(--font-md);line-height:1.45;text-wrap:pretty}
      button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-block-size:28px;border:1px solid var(--ctrl-border);border-radius:calc(var(--radius-sm) * var(--corner-scale));corner-shape:var(--corner-shape);padding:4px 10px;font:500 var(--font-md)/1.35 inherit;background:var(--ctrl-bg);color:var(--fg);box-shadow:var(--shadow-ctrl);cursor:pointer;touch-action:manipulation;transition:background-color 120ms cubic-bezier(.22,1,.36,1),border-color 120ms cubic-bezier(.22,1,.36,1)}
      button:hover{background:var(--hover)}
      button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
      .view svg,.close svg{inline-size:14px;block-size:14px}
      .close{position:absolute;inset-inline-end:10px;inset-block-start:10px;inline-size:28px;min-block-size:28px;padding:0;border-color:transparent;background:transparent;box-shadow:none;color:var(--muted)}
      .close:hover{color:var(--fg);background:var(--hover)}
      @media (pointer:coarse){button,.close{min-block-size:44px;min-inline-size:44px}}
      @media (prefers-reduced-motion:no-preference){
        section{animation:enter 180ms cubic-bezier(.25,1,.5,1)}
        .spinner{transform-origin:center;animation:spin 800ms linear infinite}
        button:active{transform:scale(.975)}
      }
      @media (prefers-reduced-motion:reduce){.spinner{transform-origin:center;animation:spin 6s linear infinite}}
      @keyframes enter{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
      @keyframes spin{to{transform:rotate(360deg)}}
      @media (forced-colors:active){
        section{border:1px solid CanvasText}
        button,.close{border:1px solid ButtonBorder}
        button:focus-visible{outline:2px solid Highlight}
      }
    `;
    if (
      typeof CSSStyleSheet === "function" &&
      "replaceSync" in CSSStyleSheet.prototype &&
      "adoptedStyleSheets" in root
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];
    } else {
      const style = document.createElement("style");
      style.textContent = css;
      root.appendChild(style);
    }

    const card = document.createElement("section");
    const icon = document.createElement("span");
    icon.className = "state-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(
      createLucide("circle-check", "check", [
        ["circle", { cx: "12", cy: "12", r: "10" }],
        ["path", { d: "m16 9-5.5 5.5L8 12" }],
      ]),
      createLucide("circle-x", "cross", [
        ["circle", { cx: "12", cy: "12", r: "10" }],
        ["path", { d: "m15 9-6 6" }],
        ["path", { d: "m9 9 6 6" }],
      ]),
      createLucide("circle-alert", "warning", [
        ["circle", { cx: "12", cy: "12", r: "10" }],
        ["line", { x1: "12", x2: "12", y1: "8", y2: "12" }],
        ["line", { x1: "12", x2: "12.01", y1: "16", y2: "16" }],
      ]),
      createLucide("loader-circle", "spinner", [["path", { d: "M21 12a9 9 0 1 1-6.219-8.56" }]]),
    );

    const body = document.createElement("div");
    body.className = "body";

    const copy = document.createElement("div");
    copy.className = "feedback-copy";

    const brand = document.createElement("small");
    brand.lang = "en";
    brand.textContent = "Hooky";

    const title = document.createElement("strong");
    const text = document.createElement("p");
    copy.append(brand, title, text);

    const politeLive = document.createElement("div");
    politeLive.className = "sr-only";
    politeLive.setAttribute("role", "status");
    politeLive.setAttribute("aria-live", "polite");
    politeLive.setAttribute("aria-atomic", "true");

    const assertiveLive = document.createElement("div");
    assertiveLive.className = "sr-only";
    assertiveLive.setAttribute("role", "alert");
    assertiveLive.setAttribute("aria-live", "assertive");
    assertiveLive.setAttribute("aria-atomic", "true");

    const view = document.createElement("button");
    view.type = "button";
    view.className = "view";
    const viewLabel = document.createElement("span");
    view.append(
      viewLabel,
      createLucide("arrow-right", "icon", [
        ["path", { d: "M5 12h14" }],
        ["path", { d: "m12 5 7 7-7 7" }],
      ]),
    );
    view.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      void chrome.runtime.sendMessage({ type: "OPEN_PANEL", showResult: true }).catch(() => {});
    });

    const close = document.createElement("button");
    close.type = "button";
    close.className = "close";
    close.append(
      createLucide("x", "icon", [
        ["path", { d: "M18 6 6 18" }],
        ["path", { d: "m6 6 12 12" }],
      ]),
    );

    const removeMount = (restoreFocus = false) => {
      if (state.timer) clearTimeout(state.timer);
      if (state.announceTimer) clearTimeout(state.announceTimer);
      state.timer = null;
      state.announceTimer = null;
      if (typeof mount.hidePopover === "function") {
        try {
          mount.hidePopover();
        } catch {
          /* Ignore popover teardown errors on detached mounts. */
        }
      }
      mount.remove();
      if (globalThis[STATE_KEY] === state) delete globalThis[STATE_KEY];
      if (restoreFocus && state.previousFocus?.isConnected) {
        state.previousFocus.focus({ preventScroll: true });
      }
    };
    close.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      removeMount(true);
    });

    body.append(copy, view);
    card.append(icon, body, close, politeLive, assertiveLive);
    root.appendChild(card);

    state = {
      mount,
      root,
      card,
      politeLive,
      assertiveLive,
      title,
      text,
      viewLabel,
      close,
      previousFocus,
      sendId: "",
      startedAt: 0,
      state: "",
      timer: null,
      announceTimer: null,
      expired: false,
      removeMount,
    };

    const dismissIfInactive = () => {
      if (state.expired && state.state === "success" && !card.matches(":hover, :focus-within")) {
        state.removeMount();
      }
    };
    card.addEventListener("pointerleave", dismissIfInactive);
    card.addEventListener("focusout", () => setTimeout(dismissIfInactive, 0));

    globalThis[STATE_KEY] = state;
    document.documentElement.appendChild(mount);
    if (typeof mount.showPopover === "function") {
      try {
        mount.showPopover();
      } catch {
        /* Fallback to fixed positioning when Top Layer popover is unavailable. */
      }
    }
  }

  if (theme === "light" || theme === "dark") state.mount.setAttribute("data-theme", theme);
  else state.mount.removeAttribute("data-theme");

  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (state.announceTimer) {
    clearTimeout(state.announceTimer);
    state.announceTimer = null;
  }
  state.expired = false;
  state.sendId = result.id;
  state.startedAt = result.startedAt;
  state.state = result.state;

  const urgent = result.state === "failed" || result.state === "unknown";
  state.card.lang = locale || "en";
  state.card.dataset.state = result.state;
  state.title.textContent = result.name;
  state.text.textContent = message;
  state.viewLabel.textContent = labels.view;
  state.close.setAttribute("aria-label", labels.close);
  state.close.title = labels.close;

  state.politeLive.textContent = "";
  state.assertiveLive.textContent = "";
  const announcement = `${result.name}: ${message}`;
  const liveNode = urgent ? state.assertiveLive : state.politeLive;
  state.announceTimer = setTimeout(() => {
    liveNode.textContent = announcement;
  }, 0);

  if (result.state === "success") {
    const tokenId = result.id;
    const tokenStarted = result.startedAt;
    state.timer = setTimeout(() => {
      if (state.sendId !== tokenId || state.startedAt !== tokenStarted) return;
      state.expired = true;
      if (!state.card.matches(":hover, :focus-within")) state.removeMount();
    }, 8000);
  }
  return true;
}

async function showBadge(result) {
  const target = result.tabId === null ? {} : { tabId: result.tabId };
  const text = { sending: "…", success: "✓", failed: "✗", unknown: "?" }[result.state];
  const color = { sending: "#7447a3", success: "#4a9", failed: "#c44", unknown: "#946200" }[
    result.state
  ];
  await Promise.allSettled([
    chrome.action.setBadgeText({ ...target, text }),
    chrome.action.setBadgeBackgroundColor({ ...target, color }),
    chrome.action.setTitle({
      ...target,
      title: `Hooky · ${result.name} · ${resultMessage(result)}`,
    }),
  ]);
}

/** Permission is requested only by the settings gesture, never while sending. */
export async function showDesktopNotification(result) {
  if (result.state === "sending") return;
  const mode = (await loadStore()).notificationMode;
  if (mode !== "all" && !(mode === "errors" && result.state !== "success")) return;
  if (!(await chrome.permissions.contains({ permissions: ["notifications"] }))) return;
  await chrome.notifications.create(`hooky:${result.id}`, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("src/icons/icon128.png"),
    title: `Hooky · ${result.name}`,
    message: resultMessage(result),
    requireInteraction: result.state !== "success",
  });
}

function summarizeForTab(result) {
  if (!result || typeof result !== "object" || !("receipt" in result)) return result;
  const { receipt: _receipt, ...summary } = result;
  return summary;
}

export async function clearTabResult(tabId) {
  if (tabId == null) return;
  try {
    await chrome.storage.session.remove?.(TAB_RESULT_PREFIX + tabId);
  } catch {
    /* Ignore session storage errors during tab teardown. */
  }
}

/**
 * Serialize metadata updates so an older completion cannot replace a newer send.
 * @param {any} result
 * @param {{tab?: chrome.tabs.Tab | null, source?: string, start?: boolean}} [options]
 */
export function publishResult(result, { tab, source, start = false } = {}) {
  const prev = writes;
  const publish = (async () => {
    await prev;
    const hasTab = result.tabId !== null && result.tabId !== undefined;
    const tabKey = hasTab ? TAB_RESULT_PREFIX + result.tabId : null;
    const keys = tabKey ? [LAST_RESULT_KEY, tabKey] : [LAST_RESULT_KEY];
    let current = {};
    try {
      current = await chrome.storage.session.get(keys);
    } catch {
      /* Live feedback remains available if session storage is unavailable. */
    }
    const updates = {};
    const canReplace = (previous) =>
      !previous ||
      ((start || previous.id === result.id) &&
        (previous.lastActionAt || previous.startedAt) <= (result.lastActionAt || result.startedAt));
    if (canReplace(current[LAST_RESULT_KEY])) updates[LAST_RESULT_KEY] = result;
    if (tabKey) {
      if (!canReplace(current[tabKey])) return;
      updates[tabKey] = summarizeForTab(result);
    } else if (!updates[LAST_RESULT_KEY]) {
      return;
    }

    const tasks = [showBadge(result)];
    if (Object.keys(updates).length) tasks.unshift(chrome.storage.session.set(updates));
    await Promise.allSettled(tasks);
    try {
      await showDesktopNotification(result);
    } catch {
      /* Notification delivery must not disrupt send feedback. */
    }

    if (source === "popup" || !hasTab) return;
    let theme = "system";
    try {
      theme = (await loadStore()).theme || "system";
    } catch {
      /* Default to system theme when local storage cannot be read. */
    }
    let timer;
    try {
      const injected = await Promise.race([
        chrome.scripting.executeScript({
          target: { tabId: result.tabId },
          func: showPageFeedback,
          args: [
            {
              id: result.id,
              name: result.name,
              state: result.state,
              startedAt: result.lastActionAt || result.startedAt,
            },
            resultMessage(result),
            { view: t("viewLastResult"), close: t("dismiss") },
            tab.url,
            getUiLocale(),
            theme,
          ],
        }),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve([]), PAGE_FEEDBACK_TIMEOUT);
        }),
      ]);
      if (injected[0]?.result === true) return;
    } catch {
      /* Internal pages and navigation can prevent injection. */
    } finally {
      clearTimeout(timer);
    }
    if (result.state !== "sending") {
      try {
        await openPanel({ showResult: true });
      } catch {
        /* Ignore panel fallback errors when no window is available. */
      }
    }
  })();
  writes = publish.catch(() => {});
  return writes;
}

export async function readLastResult() {
  const data = await chrome.storage.session.get(LAST_RESULT_KEY);
  return data[LAST_RESULT_KEY] || null;
}

/** A service worker restart is not permission to repeat an interrupted request. */
export async function recoverPendingResults() {
  const data = await chrome.storage.session.get(null);
  const updates = {};
  for (const [key, result] of /** @type {Array<[string, Record<string, any>]>} */ (
    Object.entries(data)
  )) {
    if (
      (key === LAST_RESULT_KEY || key.startsWith(TAB_RESULT_PREFIX)) &&
      result.state === "sending"
    ) {
      updates[key] = {
        ...result,
        ok: false,
        state: "unknown",
        error: "requestUnconfirmed",
        finishedAt: Date.now(),
      };
      if (key !== LAST_RESULT_KEY) await showBadge(updates[key]);
    }
  }
  if (Object.keys(updates).length) await chrome.storage.session.set(updates);
}
