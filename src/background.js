import { sendWebhook, sendAnyway } from "./send.js";
import { clearRecentCache, getDuplicateCapture, RECENT_SENDS_KEY } from "./duplicates.js";
import { clearTabResult, openPanel, recoverPendingResults } from "./feedback.js";
import { handleQuickSend } from "./quicksend.js";
import { buildContextMenus, handleContextMenuClick, menuSignature } from "./contextmenu.js";

const STORE_KEY = "hooky";
const ready = (async () => {
  try {
    await recoverPendingResults();
  } catch {
    /* Ignore recovery errors when session storage is unavailable. */
  }
})();

function isPopupSender(sender) {
  if (sender?.id !== chrome.runtime.id) return false;
  const senderUrl = URL.parse(sender.url || "");
  const popupUrl = URL.parse(chrome.runtime.getURL("src/popup/popup.html"));
  return (
    !!senderUrl &&
    !!popupUrl &&
    senderUrl.origin === popupUrl.origin &&
    senderUrl.pathname === popupUrl.pathname
  );
}

async function syncMenusFromStorage() {
  try {
    const data = await chrome.storage.local.get(STORE_KEY);
    const store = /** @type {import("./store.js").HookyStore | undefined} */ (data[STORE_KEY]);
    await buildContextMenus(store?.templates || []);
  } catch {
    /* Ignore menu build errors if browser is shutting down. */
  }
}

async function runWithPanelFallback(fn) {
  try {
    await ready;
    await fn();
  } catch {
    try {
      await openPanel();
    } catch {
      /* Ignore fallback errors if no browser window is active. */
    }
  }
}

function handleNotificationClick(id) {
  if (!id.startsWith("hooky:")) return;
  void (async () => {
    try {
      await openPanel({ showResult: true });
    } catch {
      /* Ignore fallback errors if no browser window is active. */
    }
  })();
}

function attachNotificationListener() {
  const api = chrome.notifications?.onClicked;
  if (!api || api.hasListener?.(handleNotificationClick)) return;
  api.addListener(handleNotificationClick);
}

// Handle webhook execution requests from popup and panel open requests from extension contexts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;
  if (["EXECUTE_WEBHOOK", "GET_DUPLICATE_CAPTURE", "SEND_ANYWAY"].includes(type)) {
    if (!isPopupSender(sender)) {
      sendResponse({ ok: false, state: "failed", error: "requestFailed" });
      return false;
    }
  }
  if (type === "GET_DUPLICATE_CAPTURE") {
    sendResponse(getDuplicateCapture(message.token));
    return false;
  }
  if (type === "SEND_ANYWAY") {
    void (async () => {
      try {
        await ready;
        sendResponse(await sendAnyway(message.token));
      } catch {
        sendResponse({ ok: false, state: "failed", error: "requestFailed" });
      }
    })();
    return true;
  }
  if (type === "EXECUTE_WEBHOOK") {
    const { config, context } = message;
    void (async () => {
      try {
        await ready;
        const result = await sendWebhook(config, context, {
          tab: message.tab,
          source: "popup",
          resolved: message.resolved === true,
        });
        sendResponse(result);
      } catch {
        sendResponse({ ok: false, state: "failed", error: "requestFailed" });
      }
    })();
    return true;
  }
  if (type === "OPEN_PANEL") {
    if (sender?.id !== chrome.runtime.id) {
      sendResponse({ ok: false });
      return false;
    }
    void (async () => {
      try {
        await openPanel({ showResult: message.showResult === true });
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false });
      }
    })();
    return true;
  }
});

// Build context menus on extension install/update and browser startup
chrome.runtime.onInstalled?.addListener(() => {
  void syncMenusFromStorage();
});
chrome.runtime.onStartup?.addListener(() => {
  void syncMenusFromStorage();
});

// React to config changes only when menu-visible template names/URLs change,
// and clear in-memory duplicate cache when session history is cleared.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session") {
    if (RECENT_SENDS_KEY in changes && !changes[RECENT_SENDS_KEY].newValue) clearRecentCache();
    return;
  }
  if (area !== "local" || !changes[STORE_KEY]?.newValue) return;
  const oldStore = /** @type {import("./store.js").HookyStore | undefined} */ (
    changes[STORE_KEY].oldValue
  );
  const newStore = /** @type {import("./store.js").HookyStore} */ (changes[STORE_KEY].newValue);
  if (oldStore && menuSignature(oldStore.templates) === menuSignature(newStore.templates)) {
    return;
  }
  void (async () => {
    try {
      await buildContextMenus(newStore.templates || []);
    } catch {
      /* Ignore menu refresh failures during shutdown. */
    }
  })();
});

// Handle icon click — always dispatch via handleQuickSend
chrome.action.onClicked.addListener((tab) => {
  void runWithPanelFallback(() => handleQuickSend(tab));
});

// Handle context menu clicks
chrome.contextMenus.onClicked.addListener((info, tab) => {
  void runWithPanelFallback(() => handleContextMenuClick(info, tab));
});

// Clean up per-tab session result entries when tabs close
chrome.tabs?.onRemoved?.addListener((tabId) => {
  void clearTabResult(tabId);
});

attachNotificationListener();
chrome.permissions?.onAdded?.addListener((permissions) => {
  if (permissions?.permissions?.includes("notifications")) attachNotificationListener();
});
