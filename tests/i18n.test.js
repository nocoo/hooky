import { describe, it, expect, vi, beforeEach } from "bun:test";
import { applyI18n, getUiLocale, t } from "../src/i18n.js";

describe("getUiLocale", () => {
  it("normalizes @@ui_locale underscores to BCP 47 hyphens", () => {
    global.chrome = { i18n: { getMessage: vi.fn(() => "zh_CN") } };
    expect(getUiLocale()).toBe("zh-CN");
  });

  it("falls back to getUILanguage and en when @@ui_locale is empty or unresolved", () => {
    global.chrome = {
      i18n: { getMessage: vi.fn(() => "@@ui_locale"), getUILanguage: vi.fn(() => "pt_BR") },
    };
    expect(getUiLocale()).toBe("pt-BR");
    global.chrome = { i18n: { getMessage: vi.fn(() => "") } };
    expect(getUiLocale()).toBe("en");
  });
});

describe("t", () => {
  beforeEach(() => {
    global.chrome = {
      i18n: {
        getMessage: vi.fn(),
      },
    };
  });

  it("should return translated message for a key", () => {
    chrome.i18n.getMessage.mockReturnValue("Saved!");
    expect(t("saved")).toBe("Saved!");
  });

  it("should pass substitutions to getMessage", () => {
    chrome.i18n.getMessage.mockReturnValue("Success (200)");
    expect(t("successStatus", ["200"])).toBe("Success (200)");
    expect(chrome.i18n.getMessage).toHaveBeenCalledWith("successStatus", ["200"]);
  });

  it("should return key as fallback when message is empty", () => {
    chrome.i18n.getMessage.mockReturnValue("");
    expect(t("unknownKey")).toBe("unknownKey");
  });
});

describe("applyI18n", () => {
  beforeEach(() => {
    global.chrome = {
      i18n: {
        getMessage: vi.fn((key) => {
          const messages = {
            settingsTitle: "Hooky Settings",
            webhookUrlPlaceholder: "https://example.com/api/webhook",
            settingsTooltip: "Settings",
          };
          return messages[key] || "";
        }),
      },
    };
    document.body.innerHTML = "";
  });

  it("should set textContent and document lang for elements with data-i18n", () => {
    chrome.i18n.getMessage.mockImplementation((key) =>
      key === "@@ui_locale" ? "ja" : key === "settingsTitle" ? "Hooky Settings" : "",
    );
    document.body.innerHTML = '<h1 data-i18n="settingsTitle">Fallback</h1>';
    applyI18n();
    expect(document.documentElement.lang).toBe("ja");
    expect(document.querySelector("h1").textContent).toBe("Hooky Settings");
  });

  it("should set placeholder for elements with data-i18n-placeholder", () => {
    document.body.innerHTML =
      '<input data-i18n-placeholder="webhookUrlPlaceholder" placeholder="old">';
    applyI18n();
    expect(document.querySelector("input").placeholder).toBe("https://example.com/api/webhook");
  });

  it("should set title for elements with data-i18n-title", () => {
    document.body.innerHTML = '<button data-i18n-title="settingsTooltip" title="old">X</button>';
    applyI18n();
    expect(document.querySelector("button").title).toBe("Settings");
  });

  it("should not overwrite content when message is empty", () => {
    document.body.innerHTML = '<p data-i18n="unknownKey">Keep me</p>';
    applyI18n();
    expect(document.querySelector("p").textContent).toBe("Keep me");
  });

  it("should not overwrite placeholder when message is empty", () => {
    document.body.innerHTML = '<input data-i18n-placeholder="unknownKey" placeholder="Keep me">';
    applyI18n();
    expect(document.querySelector("input").placeholder).toBe("Keep me");
  });

  it("should not overwrite title when message is empty", () => {
    document.body.innerHTML = '<button data-i18n-title="unknownKey" title="Keep me">X</button>';
    applyI18n();
    expect(document.querySelector("button").title).toBe("Keep me");
  });
});
