import { describe, it, expect, beforeEach, afterEach, vi } from "bun:test";
import { applyTheme, THEME_STORAGE_KEY } from "../src/theme.js";

describe("applyTheme", () => {
  let meta;

  beforeEach(() => {
    document.documentElement.removeAttribute("data-theme");
    document.head.replaceChildren();
    meta = document.createElement("meta");
    meta.setAttribute("name", "color-scheme");
    meta.setAttribute("content", "light dark");
    document.head.appendChild(meta);
    localStorage.clear();
  });

  afterEach(() => {
    document.documentElement.removeAttribute("data-theme");
    document.head.replaceChildren();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("should set data-theme, color-scheme meta, and localStorage hint to light", () => {
    applyTheme("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(meta.getAttribute("content")).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("should set data-theme, color-scheme meta, and localStorage hint to dark", () => {
    applyTheme("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(meta.getAttribute("content")).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("should remove data-theme and restore light dark for system", () => {
    applyTheme("dark");
    applyTheme("system");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(meta.getAttribute("content")).toBe("light dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("should treat unknown value as system (remove attribute)", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    applyTheme("invalid");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("should treat undefined as system", () => {
    document.documentElement.setAttribute("data-theme", "light");
    applyTheme(undefined);
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("boots persisted theme synchronously before first paint", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    vi.resetModules();
    await import("../src/theme-boot.js");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(meta.getAttribute("content")).toBe("dark");

    document.documentElement.removeAttribute("data-theme");
    meta.setAttribute("content", "light dark");
    localStorage.removeItem(THEME_STORAGE_KEY);
    vi.resetModules();
    await import("../src/theme-boot.js");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(meta.getAttribute("content")).toBe("light dark");
  });
});
