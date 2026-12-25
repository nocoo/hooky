import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";
import { showPageFeedback } from "../src/feedback.js";
import { applyI18n } from "../src/i18n.js";

function shape(element) {
  return {
    tag: element.tagName,
    attributes: Object.fromEntries(
      [...element.attributes]
        .filter((attribute) => !["class", "data-lucide", "aria-hidden"].includes(attribute.name))
        .map((attribute) => [attribute.name, attribute.value]),
    ),
    children: [...element.children].map(shape),
  };
}

function verifyIcons(markup) {
  const parsed = new DOMParser().parseFromString(markup, "text/html");
  const icons = [
    ...parsed.querySelectorAll("svg"),
    ...[...parsed.querySelectorAll("template")].flatMap((tpl) => [
      ...tpl.content.querySelectorAll("svg"),
    ]),
  ];
  expect(icons.length).toBeGreaterThan(0);
  for (const icon of icons) {
    const name = icon.dataset.lucide;
    expect(name).toMatch(/^[a-z-]+$/);
    const original = new DOMParser()
      .parseFromString(readFileSync(`tests/fixtures/lucide/${name}.svg`, "utf8"), "text/html")
      .querySelector("svg");
    expect(shape(icon), name).toEqual(shape(original));
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
}

describe("official Lucide geometry", () => {
  it.each(["src/popup/popup.html", "src/options/options.html"])(
    "keeps icons on all buttons after translating %s",
    (file) => {
      document.body.innerHTML = readFileSync(file, "utf8").split("<body>")[1].split("</body>")[0];
      global.chrome = { i18n: { getMessage: (key) => key } };
      try {
        applyI18n();
        for (const button of document.querySelectorAll("button, [role=button]")) {
          expect(
            button.querySelector("svg[data-lucide]"),
            button.id || button.dataset.variable,
          ).not.toBeNull();
          expect(button.hasAttribute("data-i18n")).toBe(false);
        }
        for (const button of document.querySelectorAll("[data-variable]")) {
          expect(button.querySelector("span").textContent).toBe(button.dataset.variable);
        }
      } finally {
        delete global.chrome;
        document.body.replaceChildren();
      }
    },
  );

  it.each(["src/popup/popup.html", "src/options/options.html"])(
    "copies complete official SVGs in %s",
    (file) => {
      const source = readFileSync(file, "utf8");
      verifyIcons([...source.matchAll(/<svg\b[^>]*>.*?<\/svg>/gs)].map(([svg]) => svg).join(""));
    },
  );

  it("keeps zero inline HTML/SVG string sinks in options.js", () => {
    const source = readFileSync("src/options/options.js", "utf8");
    expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|<svg\b/);
  });

  it("uses complete official SVGs in isolated page feedback", () => {
    showPageFeedback(
      { id: "icon-test", name: "Test", state: "sending", startedAt: 1 },
      "Sending",
      { view: "View", close: "Close" },
      location.href,
    );
    const state = globalThis[Symbol.for("hooky.pageFeedback")];
    verifyIcons(state.root.innerHTML);
    state.removeMount();
  });

  it("uses the official chevron for native selects in light and dark themes", () => {
    const css = readFileSync("src/ui.css", "utf8");
    const matches = [...css.matchAll(/url\("data:image\/svg\+xml,([^"]+)"\)/g)];
    expect(matches.length).toBeGreaterThanOrEqual(2);
    const strokes = new Set();
    const parse = (text) => new DOMParser().parseFromString(text, "text/html").querySelector("svg");
    const expected = shape(parse(readFileSync("tests/fixtures/lucide/chevron-down.svg", "utf8")));
    for (const [, encoded] of matches) {
      const decoded = decodeURIComponent(encoded);
      const stroke = decoded.match(/stroke="(#[0-9a-fA-F]{6})"/)?.[1];
      expect(stroke).toBeTruthy();
      strokes.add(stroke.toLowerCase());
      const svg = decoded.replace(/stroke="#[0-9a-fA-F]{6}"/, 'stroke="currentColor"');
      expect(shape(parse(svg))).toEqual(expected);
    }
    expect(strokes.size).toBeGreaterThanOrEqual(2);
  });
});
