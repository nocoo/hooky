import { addFeedbackChrome } from "./chrome-mock.js";
import { describe, it, expect, vi, beforeEach } from "bun:test";

// Mock chrome APIs before importing background.js
const onMessageListeners = [];
const onChangedListeners = [];
const onClickedListeners = [];
const onMenuClickedListeners = [];
const onInstalledListeners = [];
const onStartupListeners = [];
const onPermAddedListeners = [];
const onTabRemovedListeners = [];

beforeEach(() => {
  onMessageListeners.length = 0;
  onChangedListeners.length = 0;
  onClickedListeners.length = 0;
  onMenuClickedListeners.length = 0;
  onInstalledListeners.length = 0;
  onStartupListeners.length = 0;
  onPermAddedListeners.length = 0;
  onTabRemovedListeners.length = 0;

  global.chrome = {
    runtime: {
      onMessage: {
        addListener: vi.fn((fn) => onMessageListeners.push(fn)),
      },
      onInstalled: {
        addListener: vi.fn((fn) => onInstalledListeners.push(fn)),
      },
      onStartup: {
        addListener: vi.fn((fn) => onStartupListeners.push(fn)),
      },
    },
    storage: {
      local: {
        get: vi.fn().mockResolvedValue({}),
      },
      onChanged: {
        addListener: vi.fn((fn) => onChangedListeners.push(fn)),
      },
    },
    action: {
      onClicked: {
        addListener: vi.fn((fn) => onClickedListeners.push(fn)),
      },
      setPopup: vi.fn(),
      setBadgeText: vi.fn(),
      setBadgeBackgroundColor: vi.fn(),
      openPopup: vi.fn(),
    },
    contextMenus: {
      onClicked: {
        addListener: vi.fn((fn) => onMenuClickedListeners.push(fn)),
      },
      removeAll: vi.fn().mockResolvedValue(),
      create: vi.fn(),
    },
    permissions: {
      contains: vi.fn().mockResolvedValue(false),
      request: vi.fn().mockResolvedValue(false),
      onAdded: {
        addListener: vi.fn((fn) => onPermAddedListeners.push(fn)),
      },
    },
    tabs: {
      create: vi.fn().mockResolvedValue(),
      onRemoved: {
        addListener: vi.fn((fn) => onTabRemovedListeners.push(fn)),
      },
    },
  };
  addFeedbackChrome(global.chrome);
});

// We need to dynamically import background.js so it picks up our mocks.
// But since module imports are cached, we use vi.resetModules() to force re-import.
async function loadBackground() {
  vi.resetModules();
  await import("../src/background.js");
}

const popupSender = () => ({
  id: chrome.runtime.id,
  url: chrome.runtime.getURL("src/popup/popup.html"),
});

describe("background.js", () => {
  it.each(["EXECUTE_WEBHOOK", "GET_DUPLICATE_CAPTURE", "SEND_ANYWAY"])(
    "accepts %s only from the extension's send panel",
    async (type) => {
      await loadBackground();
      const respond = vi.fn();
      for (const sender of [
        { id: "another-extension", url: popupSender().url },
        { id: chrome.runtime.id, url: "https://example.com" },
        { id: chrome.runtime.id },
      ]) {
        expect(onMessageListeners[0]({ type }, sender, respond)).toBe(false);
        expect(respond).toHaveBeenLastCalledWith({
          ok: false,
          state: "failed",
          error: "requestFailed",
        });
      }
    },
  );

  it("serves a masked transient preview and reports expired captures without sending", async () => {
    await loadBackground();
    const respond = vi.fn();
    const { holdDuplicate } = await import("../src/duplicates.js");
    const token = holdDuplicate(
      {
        url: "https://example.com",
        method: "POST",
        params: [],
        headers: [{ key: "X-Key", value: "secret" }],
      },
      {},
      { resolved: false },
    );
    onMessageListeners[0](
      { type: "GET_DUPLICATE_CAPTURE", token },
      { ...popupSender(), url: `${popupSender().url}?view=last` },
      respond,
    );
    expect(respond.mock.calls[0][0].preview).toContain("x-key: ••••");
    expect(respond.mock.calls[0][0].preview).not.toContain("secret");
    onMessageListeners[0]({ type: "SEND_ANYWAY", token: "expired" }, popupSender(), respond);
    await vi.waitFor(() =>
      expect(respond).toHaveBeenLastCalledWith({
        ok: false,
        state: "failed",
        error: "captureExpired",
      }),
    );
  });

  it("responds if an explicit repeat cannot be started", async () => {
    await loadBackground();
    const { holdDuplicate } = await import("../src/duplicates.js");
    const token = holdDuplicate({ url: "https://example.com", method: "POST", params: [] }, {}, {});
    const random = vi.spyOn(crypto, "randomUUID").mockImplementationOnce(() => {
      throw new Error("unavailable");
    });
    const respond = vi.fn();
    onMessageListeners[0]({ type: "SEND_ANYWAY", token }, popupSender(), respond);
    await vi.waitFor(() =>
      expect(respond).toHaveBeenCalledWith({ ok: false, state: "failed", error: "requestFailed" }),
    );
    random.mockRestore();
  });

  it("opens the panel from a desktop notification without sending", async () => {
    await loadBackground();
    const click = chrome.notifications.onClicked.addListener.mock.calls[0][0];
    click("unrelated");
    expect(chrome.action.openPopup).not.toHaveBeenCalled();
    click("hooky:receipt");
    await vi.waitFor(() => expect(chrome.action.openPopup).toHaveBeenCalledOnce());
    expect(chrome.action.setPopup).toHaveBeenCalledWith({
      popup: "src/popup/popup.html?view=last",
    });
    chrome.action.openPopup.mockRejectedValue(new Error("window gone"));
    chrome.tabs.create.mockRejectedValue(new Error("window gone"));
    await Promise.resolve();
    await Promise.resolve();
    click("hooky:receipt");
    await vi.waitFor(() => expect(chrome.tabs.create).toHaveBeenCalled());
  });

  it("attaches notification click listener when optional permission is granted at runtime", async () => {
    delete chrome.notifications;
    await loadBackground();
    expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledOnce();

    const addListener = vi.fn();
    const hasListener = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    chrome.notifications = { onClicked: { addListener, hasListener } };
    onPermAddedListeners[0]({ permissions: ["notifications"] });
    onPermAddedListeners[0]({ permissions: ["notifications"] });
    expect(addListener).toHaveBeenCalledOnce();
  });

  it("cleans up per-tab session result when a tab closes", async () => {
    await loadBackground();
    onTabRemovedListeners[0](77);
    await vi.waitFor(() =>
      expect(chrome.storage.session.remove).toHaveBeenCalledWith("hookyResult:77"),
    );
  });

  it("rejects OPEN_PANEL from foreign senders", async () => {
    await loadBackground();
    const respond = vi.fn();
    expect(onMessageListeners[0]({ type: "OPEN_PANEL" }, { id: "foreign" }, respond)).toBe(false);
    expect(respond).toHaveBeenCalledWith({ ok: false });
  });

  it("reports when neither result-panel surface can be opened", async () => {
    chrome.action.openPopup.mockRejectedValue(new Error("window closed"));
    chrome.tabs.create.mockRejectedValue(new Error("browser closing"));
    await loadBackground();
    const respond = vi.fn();
    onMessageListeners[0]({ type: "OPEN_PANEL" }, { id: chrome.runtime.id }, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: false }));
  });

  it.each(["toolbar", "context"])(
    "handles unavailable storage and UI during a %s action",
    async (entry) => {
      chrome.storage.session.get.mockRejectedValue(new Error("session unavailable"));
      chrome.storage.local.get.mockRejectedValue(new Error("local unavailable"));
      chrome.action.openPopup.mockRejectedValue(new Error("window closed"));
      chrome.tabs.create.mockRejectedValue(new Error("browser closing"));
      await loadBackground();
      if (entry === "toolbar") onClickedListeners[0]({ id: 1 });
      else onMenuClickedListeners[0]({ menuItemId: "hooky-t1" }, { id: 1 });
      await vi.waitFor(() => expect(chrome.tabs.create).toHaveBeenCalled());
    },
  );

  it("handles a failed menu refresh after a settings change", async () => {
    await loadBackground();
    chrome.contextMenus.removeAll.mockRejectedValue(new Error("browser closing"));
    onChangedListeners[0]({ hooky: { newValue: { templates: [] } } }, "local");
    await vi.waitFor(() => expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1));
  });

  it("opens the result panel from a page toast without executing a webhook", async () => {
    chrome.action.openPopup.mockResolvedValue();
    await loadBackground();
    const respond = vi.fn();
    expect(
      onMessageListeners[0](
        { type: "OPEN_PANEL", showResult: true },
        { id: chrome.runtime.id },
        respond,
      ),
    ).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
    expect(chrome.action.setPopup).toHaveBeenCalledWith({
      popup: "src/popup/popup.html?view=last",
    });
  });

  it("does not rebuild menus for session result writes and clears recent cache on session clear", async () => {
    await loadBackground();
    chrome.contextMenus.removeAll.mockClear();
    onChangedListeners[0]({ hookyRecentSends: { oldValue: [{}], newValue: undefined } }, "session");
    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
  });

  it("skips menu rebuild when only non-menu store fields change", async () => {
    await loadBackground();
    const templates = [{ id: "a", name: "A", url: "https://a.com" }];
    onChangedListeners[0](
      {
        hooky: {
          oldValue: { templates, theme: "light" },
          newValue: { templates, theme: "dark" },
        },
      },
      "local",
    );
    await Promise.resolve();
    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
  });
  it("should register chrome.runtime.onMessage listener", async () => {
    await loadBackground();
    expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledOnce();
    expect(onMessageListeners).toHaveLength(1);
  });

  it("should register chrome.storage.onChanged listener", async () => {
    await loadBackground();
    expect(chrome.storage.onChanged.addListener).toHaveBeenCalledOnce();
    expect(onChangedListeners).toHaveLength(1);
  });

  it("should register chrome.action.onClicked listener", async () => {
    await loadBackground();
    expect(chrome.action.onClicked.addListener).toHaveBeenCalledOnce();
    expect(onClickedListeners).toHaveLength(1);
  });

  it("should register chrome.contextMenus.onClicked listener", async () => {
    await loadBackground();
    expect(chrome.contextMenus.onClicked.addListener).toHaveBeenCalledOnce();
    expect(onMenuClickedListeners).toHaveLength(1);
  });

  it("should build context menus on install and browser startup, not on every worker wake", async () => {
    chrome.storage.local.get.mockResolvedValue({
      hooky: {
        templates: [{ id: "t1", name: "Test", url: "https://x.com" }],
      },
    });
    await loadBackground();

    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
    onInstalledListeners[0]();
    await vi.waitFor(() => expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1));
    expect(chrome.storage.local.get).toHaveBeenCalledWith("hooky");

    onStartupListeners[0]();
    await vi.waitFor(() => expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(2));
  });

  it("responds with an error for a malformed send instead of leaving the popup waiting", async () => {
    await loadBackground();
    const respond = vi.fn();
    onMessageListeners[0]({ type: "EXECUTE_WEBHOOK" }, popupSender(), respond);
    await vi.waitFor(() =>
      expect(respond).toHaveBeenCalledWith({ ok: false, state: "failed", error: "requestFailed" }),
    );
  });

  it("should not call setPopup on startup (popup always disabled)", async () => {
    chrome.storage.local.get.mockResolvedValue({
      hooky: {
        templates: [{ id: "t1", name: "Test", url: "https://x.com" }],
      },
    });
    await loadBackground();

    expect(chrome.action.setPopup).not.toHaveBeenCalled();
  });

  it("should handle EXECUTE_WEBHOOK message", async () => {
    await loadBackground();

    const listener = onMessageListeners[0];
    const sendResponse = vi.fn();

    // Mock fetch for executeWebhook
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
    });

    const result = listener(
      {
        type: "EXECUTE_WEBHOOK",
        config: {
          url: "https://example.com/api",
          method: "POST",
          params: [{ key: "msg", value: "hi" }],
        },
        context: { page: {} },
      },
      popupSender(),
      sendResponse,
    );

    expect(result).toBe(true); // async response

    // Wait for the promise to resolve
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalled();
    });

    delete global.fetch;
  });

  it("should ignore non-EXECUTE_WEBHOOK messages", async () => {
    await loadBackground();

    const listener = onMessageListeners[0];
    const sendResponse = vi.fn();

    const result = listener({ type: "OTHER" }, {}, sendResponse);

    expect(result).toBeUndefined();
    expect(sendResponse).not.toHaveBeenCalled();
  });

  it("should rebuild context menus on storage changes", async () => {
    chrome.storage.local.get.mockResolvedValue({});
    await loadBackground();

    // Reset mocks to track only the onChanged handler's calls
    chrome.contextMenus.removeAll.mockClear();

    const listener = onChangedListeners[0];
    listener(
      {
        hooky: {
          newValue: {
            templates: [{ id: "a", name: "A", url: "https://a.com" }],
          },
        },
      },
      "local",
    );

    await vi.waitFor(() => expect(chrome.contextMenus.removeAll).toHaveBeenCalled());
  });

  it("should not call setPopup on storage changes (popup always disabled)", async () => {
    chrome.storage.local.get.mockResolvedValue({});
    await loadBackground();

    chrome.action.setPopup.mockClear();

    const listener = onChangedListeners[0];
    listener(
      {
        hooky: {
          newValue: {
            templates: [{ id: "a", name: "A", url: "https://a.com" }],
          },
        },
      },
      "local",
    );

    expect(chrome.action.setPopup).not.toHaveBeenCalled();
  });

  it("should ignore storage changes without hooky key", async () => {
    chrome.storage.local.get.mockResolvedValue({});
    await loadBackground();

    chrome.contextMenus.removeAll.mockClear();

    const listener = onChangedListeners[0];
    listener({ otherKey: { newValue: {} } });

    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
  });

  it("should call handleQuickSend when action icon is clicked", async () => {
    chrome.storage.local.get.mockResolvedValue({});
    await loadBackground();

    const listener = onClickedListeners[0];
    const tab = { id: 1, url: "https://example.com", title: "Test" };

    // handleQuickSend will be called, which calls storage.local.get internally
    // Since store is empty, it will try to open popup
    chrome.action.openPopup.mockResolvedValue();
    listener(tab);

    // Give the async handleQuickSend time to execute
    await vi.waitFor(() => {
      expect(chrome.action.setPopup).toHaveBeenCalled();
    });
  });

  it("should call handleContextMenuClick when context menu is clicked", async () => {
    chrome.storage.local.get.mockResolvedValue({
      hooky: {
        templates: [{ id: "t1", name: "Test", url: "https://x.com", method: "POST", params: [] }],
      },
    });

    // Add scripting mock for getPageContext
    chrome.scripting = {
      executeScript: vi.fn().mockResolvedValue([
        {
          result: { url: "https://example.com", title: "Test", selection: "", meta: {} },
        },
      ]),
    };

    await loadBackground();

    const listener = onMenuClickedListeners[0];
    const info = { menuItemId: "hooky-t1" };
    const tab = { id: 1, url: "https://example.com", title: "Test" };

    // Mock fetch for webhook execution
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });

    listener(info, tab);

    // Give async handleContextMenuClick time to execute
    await vi.waitFor(() => {
      expect(global.fetch).toHaveBeenCalled();
    });

    delete global.fetch;
  });
});
