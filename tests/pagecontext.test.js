import { describe, it, expect, vi, beforeEach } from "bun:test";
import { getPageContext, usesPageText } from "../src/pagecontext.js";

describe("getPageContext", () => {
  beforeEach(() => {
    global.chrome = {
      scripting: {
        executeScript: vi.fn(),
      },
    };
  });

  it("requests text only when a used parameter or header references page.text", async () => {
    const page = { text: "Full page" };
    chrome.scripting.executeScript.mockResolvedValue([{ result: { page } }]);
    const ctx = await getPageContext(
      { id: 1 },
      { headers: [{ key: "X-Text", value: "{{ page.text }}" }] },
    );
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 1 },
      func: expect.any(Function),
      args: [true],
    });
    expect(ctx.page.text).toBe("Full page");
  });

  it("keeps restricted-page fallback when text is requested", async () => {
    chrome.scripting.executeScript.mockRejectedValue(new Error("Restricted page"));
    const ctx = await getPageContext(
      { id: 1, url: "chrome://settings", title: "Settings" },
      { params: [{ key: "text", value: "{{page.text}}" }] },
    );
    expect(ctx.page.url).toBe("chrome://settings");
    expect(ctx.page.text).toBeUndefined();
  });

  it("should return fallback when tab is null", async () => {
    const ctx = await getPageContext(null);
    expect(ctx).toEqual({
      page: { url: "", title: "", selection: "", meta: {} },
    });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it("should return fallback when tab is undefined", async () => {
    const ctx = await getPageContext(undefined);
    expect(ctx).toEqual({
      page: { url: "", title: "", selection: "", meta: {} },
    });
  });

  it("should return fallback when tab has no id", async () => {
    const tab = { url: "chrome://extensions", title: "Extensions" };
    const ctx = await getPageContext(tab);
    expect(ctx).toEqual({
      page: { url: "chrome://extensions", title: "Extensions", selection: "", meta: {} },
    });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it("should return fallback when tab has no id, url, or title", async () => {
    const ctx = await getPageContext({});
    expect(ctx).toEqual({
      page: { url: "", title: "", selection: "", meta: {} },
    });
  });

  it("should inject script and return result", async () => {
    const pageData = {
      page: {
        url: "https://example.com",
        title: "Example",
        selection: "hello",
        meta: { description: "A page" },
      },
    };
    chrome.scripting.executeScript.mockResolvedValue([{ result: pageData }]);

    const tab = { id: 42, url: "https://example.com", title: "Example" };
    const ctx = await getPageContext(tab);

    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 42 },
      func: expect.any(Function),
      args: [false],
    });
    expect(ctx).toEqual(pageData);
  });

  it("should return fallback when executeScript returns null result", async () => {
    chrome.scripting.executeScript.mockResolvedValue([{ result: null }]);

    const tab = { id: 1, url: "https://example.com", title: "Tab Title" };
    const ctx = await getPageContext(tab);

    expect(ctx).toEqual({
      page: { url: "https://example.com", title: "Tab Title", selection: "", meta: {} },
    });
  });

  it("should return fallback when executeScript returns empty array", async () => {
    chrome.scripting.executeScript.mockResolvedValue([]);

    const tab = { id: 1, url: "https://example.com", title: "Tab Title" };
    const ctx = await getPageContext(tab);

    expect(ctx).toEqual({
      page: { url: "https://example.com", title: "Tab Title", selection: "", meta: {} },
    });
  });

  it("should return fallback when executeScript returns null", async () => {
    chrome.scripting.executeScript.mockResolvedValue(null);

    const tab = { id: 1, url: "https://example.com", title: "Tab Title" };
    const ctx = await getPageContext(tab);

    expect(ctx).toEqual({
      page: { url: "https://example.com", title: "Tab Title", selection: "", meta: {} },
    });
  });

  it("should return fallback when executeScript throws", async () => {
    chrome.scripting.executeScript.mockRejectedValue(new Error("Cannot access chrome:// URLs"));

    const tab = { id: 1, url: "chrome://settings", title: "Settings" };
    const ctx = await getPageContext(tab);

    expect(ctx).toEqual({
      page: { url: "chrome://settings", title: "Settings", selection: "", meta: {} },
    });
  });

  it("should pass extractPageContext as the func parameter", async () => {
    chrome.scripting.executeScript.mockResolvedValue([
      {
        result: { page: { url: "https://x.com", title: "X", selection: "", meta: {} } },
      },
    ]);

    const tab = { id: 5, url: "https://x.com", title: "X" };
    await getPageContext(tab);

    const call = chrome.scripting.executeScript.mock.calls[0][0];
    expect(call.target).toEqual({ tabId: 5 });
    expect(typeof call.func).toBe("function");
    expect(call.func.name).toBe("extractPageContext");
  });
});

describe("usesPageText", () => {
  it.each([
    [undefined, false],
    [{}, false],
    [{ params: [{ key: "text", value: "{{page.text}}" }] }, true],
    [{ headers: [{ key: "X-Text", value: "prefix {{ page.text }} suffix" }] }, true],
    [{ params: [{ key: "", value: "{{page.text}}" }] }, false],
    [
      { params: [{ key: "text", value: "{{page.selection}} page.text {{page.text.extra}}" }] },
      false,
    ],
    [
      {
        url: "https://example.com/{{page.text}}",
        params: [{ key: "{{page.text}}", value: "literal" }],
      },
      false,
    ],
  ])("detects text bindings in %j", (config, expected) => {
    expect(usesPageText(config)).toBe(expected);
  });
});
