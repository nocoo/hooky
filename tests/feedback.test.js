import { beforeEach, afterEach, expect, it, vi } from "bun:test";
import { clearTabResult, showPageFeedback } from "../src/feedback.js";

const STATE_KEY = Symbol.for("hooky.pageFeedback");
const labels = { view: "Latest send", close: "Dismiss" };
const result = { id: "a", name: "Save", state: "sending", startedAt: 1 };
const state = () => globalThis[STATE_KEY];
const mount = () => (state()?.mount?.isConnected ? state().mount : null);
const root = () => state()?.root || null;

let clickHandlers;

function triggerTrustedClick(button) {
  const handler = clickHandlers.get(button);
  expect(typeof handler).toBe("function");
  handler({ isTrusted: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  clickHandlers = new Map();
  const originalAdd = window.EventTarget.prototype.addEventListener;
  vi.spyOn(window.EventTarget.prototype, "addEventListener").mockImplementation(
    function add(type, listener, options) {
      if (type === "click") clickHandlers.set(this, listener);
      return originalAdd.call(this, type, listener, options);
    },
  );
  state()?.removeMount();
  document.body.replaceChildren();
  global.chrome = { runtime: { sendMessage: vi.fn().mockResolvedValue({ ok: true }) } };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  state()?.removeMount();
  document.body.replaceChildren();
});

it("shows isolated closed-shadow feedback, ignores untrusted synthetic clicks, and restores focus on trusted close", async () => {
  const decoy = document.createElement("div");
  decoy.id = "__hooky_send_feedback";
  decoy.dataset.startedAt = "99999999999999";
  const hostButton = document.createElement("button");
  hostButton.textContent = "Host CTA";
  document.body.append(decoy, hostButton);
  hostButton.focus();
  expect(document.activeElement).toBe(hostButton);

  expect(showPageFeedback(result, "Sending…", labels, location.href, "zh-CN", "dark")).toBe(true);
  expect(mount()).not.toBeNull();
  expect(mount()).not.toBe(decoy);
  expect(mount().id).toBe("");
  expect(mount().shadowRoot).toBeNull();
  expect(mount().dataset.sendId).toBeUndefined();
  expect(mount().getAttribute("data-theme")).toBe("dark");
  expect(root().querySelector("section").lang).toBe("zh-CN");

  const polite = root().querySelector('[role="status"][aria-live="polite"]');
  const assertive = root().querySelector('[role="alert"][aria-live="assertive"]');
  expect(polite).not.toBeNull();
  expect(assertive).not.toBeNull();
  expect(polite.querySelector("button")).toBeNull();
  expect(assertive.querySelector("button")).toBeNull();
  // Live region mounts empty first, then announces on next tick
  expect(polite.textContent).toBe("");
  await vi.advanceTimersByTimeAsync(0);
  expect(polite.textContent).toContain("Save");
  expect(polite.textContent).toContain("Sending…");

  // Untrusted synthetic clicks must be ignored
  root().querySelector(".view").click();
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  root().querySelector(".close").click();
  expect(mount()).not.toBeNull();

  // Trusted clicks work and close restores prior host focus
  triggerTrustedClick(root().querySelector(".view"));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: "OPEN_PANEL", showResult: true });
  await vi.advanceTimersByTimeAsync(9000);
  expect(mount()).not.toBeNull();

  hostButton.blur();
  triggerTrustedClick(root().querySelector(".close"));
  expect(mount()).toBeNull();
  expect(document.activeElement).toBe(hostButton);
});

it("keeps errors visible, treats all supplied text as text, and keeps permanent polite/assertive live nodes separate", async () => {
  showPageFeedback(
    { ...result, state: "failed", name: '<img src=x onerror="alert(1)">' },
    "<b>Failed</b>",
    labels,
    location.href,
    "en",
    "light",
  );
  expect(mount().getAttribute("data-theme")).toBe("light");
  expect(root().querySelector("img")).toBeNull();
  const alert = root().querySelector('[role="alert"][aria-live="assertive"]');
  expect(alert).not.toBeNull();
  expect(alert.querySelector("button")).toBeNull();
  await vi.advanceTimersByTimeAsync(0);
  expect(alert.textContent).toContain("<b>Failed</b>");
  expect(root().querySelector(".close").getAttribute("aria-label")).toBe("Dismiss");
  await vi.advanceTimersByTimeAsync(60000);
  expect(mount()).not.toBeNull();
});

it("reuses the same card and never mutates live region roles across sending -> failed transitions", async () => {
  showPageFeedback(result, "Sending…", labels, location.href);
  const firstCard = root().querySelector("section");
  const polite = root().querySelector('[role="status"][aria-live="polite"]');
  const assertive = root().querySelector('[role="alert"][aria-live="assertive"]');
  await vi.advanceTimersByTimeAsync(0);
  expect(polite.textContent).toContain("Sending…");

  showPageFeedback({ ...result, state: "failed" }, "Failed", labels, location.href);
  expect(root().querySelector("section")).toBe(firstCard);
  expect(root().querySelector('[role="status"][aria-live="polite"]')).toBe(polite);
  expect(root().querySelector('[role="alert"][aria-live="assertive"]')).toBe(assertive);
  expect(polite.getAttribute("role")).toBe("status");
  expect(assertive.getAttribute("role")).toBe("alert");
  await vi.advanceTimersByTimeAsync(0);
  expect(polite.textContent).toBe("");
  expect(assertive.textContent).toContain("Failed");
});

it("keeps a success available during interaction and dismisses it after leaving", async () => {
  showPageFeedback({ ...result, state: "success" }, "Done", labels, location.href);
  const card = root().querySelector("section");
  const interacting = vi.spyOn(card, "matches").mockReturnValue(true);
  card.dispatchEvent(new Event("pointerleave"));
  expect(mount()).not.toBeNull();
  await vi.advanceTimersByTimeAsync(8000);
  expect(mount()).not.toBeNull();
  card.dispatchEvent(new Event("focusout"));
  await vi.advanceTimersByTimeAsync(0);
  expect(mount()).not.toBeNull();
  interacting.mockReturnValue(false);
  card.dispatchEvent(new Event("pointerleave"));
  expect(mount()).toBeNull();
});

it("expires success after eight seconds without dismissing a subsequent send", async () => {
  showPageFeedback({ ...result, state: "success" }, "Success", labels, location.href);
  await vi.advanceTimersByTimeAsync(4000);
  showPageFeedback({ ...result, id: "b", startedAt: 2 }, "Sending again", labels, location.href);
  showPageFeedback(result, "Older completion", labels, location.href);
  await vi.advanceTimersByTimeAsync(4000);
  expect(root().textContent).toContain("Sending again");
  showPageFeedback(
    { ...result, id: "b", startedAt: 2, state: "success" },
    "Done",
    labels,
    location.href,
  );
  await vi.advanceTimersByTimeAsync(8000);
  expect(mount()).toBeNull();
});

it("does not inject into a different page after navigation", () => {
  expect(showPageFeedback(result, "Sending", labels, "https://elsewhere.example")).toBe(false);
  expect(mount()).toBeNull();
});

it("ignores a delayed sending toast after its final outcome has already appeared", () => {
  showPageFeedback({ ...result, state: "success" }, "Done", labels, location.href);
  showPageFeedback(result, "Delayed sending", labels, location.href);
  expect(root().textContent).toContain("Done");
  expect(root().textContent).not.toContain("Delayed sending");
});

it("keeps a repeated-result toast for its own full lifetime", async () => {
  showPageFeedback({ ...result, state: "success" }, "Done", labels, location.href);
  await vi.advanceTimersByTimeAsync(4000);
  showPageFeedback(
    { ...result, state: "success", startedAt: 2 },
    "Repeated request skipped",
    labels,
    location.href,
  );
  await vi.advanceTimersByTimeAsync(4000);
  expect(root().textContent).toContain("Repeated request skipped");
  await vi.advanceTimersByTimeAsync(4000);
  expect(mount()).toBeNull();
});

it("allows result viewing to fail without an unhandled page error", async () => {
  chrome.runtime.sendMessage.mockRejectedValue(new Error("extension unavailable"));
  showPageFeedback({ ...result, state: "unknown" }, "Unconfirmed", labels, location.href);
  triggerTrustedClick(root().querySelector(".view"));
  await Promise.resolve();
  expect(root().querySelector('[role="alert"]')).not.toBeNull();
});

it("falls back when the document has no root", () => {
  vi.stubGlobal("document", { documentElement: null });
  expect(showPageFeedback(result, "Sending", labels, location.href)).toBe(false);
});

it("clears per-tab session summary and ignores null tabId or storage failures", async () => {
  const remove = vi.fn().mockResolvedValue();
  global.chrome = { storage: { session: { remove } } };
  await clearTabResult(null);
  expect(remove).not.toHaveBeenCalled();
  await clearTabResult(42);
  expect(remove).toHaveBeenCalledWith("hookyResult:42");
  remove.mockRejectedValueOnce(new Error("closed"));
  await clearTabResult(99);
});
